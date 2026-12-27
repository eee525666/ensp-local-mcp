import type {
  ConfigurationSnapshotResult,
  ConfigurationSnapshotWriter,
} from "./configuration-snapshot.js";
import type {
  ConfigurationTransactionJournal,
  ConfigurationTransactionRecord,
  ConfigurationTransactionStage,
  JournalStageName,
  JournalStageStatus,
} from "./configuration-journal.js";
import type {
  BaseStoredConfigurationPlan,
  OperationError,
  PersistPolicy,
  TransactionStage,
  TransactionStageName,
  TransactionStageStatus,
  TransactionStatus,
} from "./configuration-contract.js";
import {
  transactionProjection,
} from "./configuration-contract.js";
import type { RunningConfigurationSnapshot } from "./console.js";
import { AppError, asAppError } from "./errors.js";

export interface TransactionChangeAdapter<
  TContext,
  TApplied,
  TSaved,
  TRollback,
  TRecovery,
> {
  plan: BaseStoredConfigurationPlan;
  snapshotVlanId: number;
  change: Record<string, unknown>;
  precheck(): Promise<{
    context: TContext;
    details: Record<string, unknown>;
  }>;
  readRunningConfiguration(
    context: TContext,
  ): Promise<RunningConfigurationSnapshot>;
  apply(context: TContext): Promise<TApplied>;
  applySucceeded(applied: TApplied): boolean;
  applyDetails(applied: TApplied): Record<string, unknown>;
  readback(
    context: TContext,
    applied: TApplied,
  ): { verified: boolean; details: Record<string, unknown> };
  save(context: TContext, applied: TApplied): Promise<TSaved>;
  saveSucceeded(saved: TSaved): boolean;
  saveError(saved: TSaved): OperationError | null;
  saveDetails(saved: TSaved): Record<string, unknown>;
  finalVerify(
    context: TContext,
    applied: TApplied,
    saved: TSaved,
  ): Promise<{ verified: boolean; details: Record<string, unknown> }>;
  rollback(context: TContext): Promise<TRollback>;
  rollbackSucceeded(rollback: TRollback): boolean;
  recover(context: TContext): Promise<TRecovery>;
  recoveryStatus(recovery: TRecovery): TransactionStatus;
  applyError(applied: TApplied): OperationError | null;
}

export interface TransactionRunResult<
  TApplied,
  TSaved,
  TRollback,
  TRecovery,
> {
  phase:
    | "committed"
    | "snapshot_failed"
    | "apply_failed"
    | "save_failed"
    | "final_verify_failed";
  status: TransactionStatus;
  snapshot: ConfigurationSnapshotResult | null;
  transactionLogPath: string | null;
  transaction: ReturnType<typeof transactionProjection>;
  applied: TApplied | null;
  persistence: TSaved | null;
  rollback: TRollback | null;
  recovery: TRecovery | null;
  error: OperationError | null;
  errorField: "snapshotError" | "saveError" | "finalVerificationError" | null;
  persistPolicy: PersistPolicy;
  saved: boolean;
  inSync: boolean;
}

export interface ConfigurationTransactionRunnerOptions {
  now: () => Date;
  snapshotWriter?: ConfigurationSnapshotWriter;
  transactionJournal?: ConfigurationTransactionJournal;
  persistPolicy?: PersistPolicy;
}

export interface CapturedRollbackResult {
  result: unknown;
  verified: boolean;
}

export class ConfigurationTransactionRunner {
  readonly #now: () => Date;
  readonly #snapshotWriter: ConfigurationSnapshotWriter | undefined;
  readonly #transactionJournal: ConfigurationTransactionJournal | undefined;
  readonly #persistPolicy: PersistPolicy;
  readonly #stages = new Map<TransactionStageName, TransactionStage>();
  readonly #journalStages: Map<JournalStageName, ConfigurationTransactionStage>;
  readonly #journal: ConfigurationTransactionRecord;
  #transactionLogPath: string | null = null;
  #snapshot: ConfigurationSnapshotResult | null = null;

  constructor(options: ConfigurationTransactionRunnerOptions) {
    this.#now = options.now;
    this.#snapshotWriter = options.snapshotWriter;
    this.#transactionJournal = options.transactionJournal;
    this.#persistPolicy = options.persistPolicy ?? "save_or_rollback";
    this.#journalStages = this.createJournalStages();
    this.#journal = {
      schemaVersion: 1,
      planId: "",
      kind: "create_vlan",
      labId: "",
      topologyRevision: "",
      device: {
        id: "",
        name: "",
        model: "",
        consolePort: 0,
      },
      change: {},
      status: "running",
      currentStage: "precheck",
      stages: [],
      snapshot: null,
      error: null,
      startedAt: "",
      updatedAt: "",
      completedAt: null,
    };
  }

  async run<TContext, TApplied, TSaved, TRollback, TRecovery>(
    adapter: TransactionChangeAdapter<
      TContext,
      TApplied,
      TSaved,
      TRollback,
      TRecovery
    >,
  ): Promise<TransactionRunResult<TApplied, TSaved, TRollback, TRecovery>> {
    this.initialize(adapter);
    let context: TContext | null = null;
    let applied: TApplied | null = null;
    let persistence: TSaved | null = null;

    try {
      this.setJournalStage("precheck", "running");
      this.#transactionLogPath = await this.writeTransactionJournal(
        "running",
        "precheck",
      );
      const checked = await adapter.precheck();
      context = checked.context;
      this.recordStage("precheck", "succeeded", checked.details);
      this.setJournalStage("precheck", "succeeded", checked.details);

      this.setJournalStage("snapshot", "running");
      this.#transactionLogPath = await this.writeTransactionJournal(
        "running",
        "snapshot",
      );
      try {
        if (!this.#snapshotWriter) {
          throw new AppError(
            "CONFIGURATION_SNAPSHOT_FAILED",
            "No configuration snapshot writer is configured; the device was not changed.",
          );
        }
        const runningConfiguration =
          await adapter.readRunningConfiguration(context);
        this.#snapshot = await this.#snapshotWriter.write({
          planId: adapter.plan.id,
          labId: adapter.plan.labId,
          topologyRevision: adapter.plan.topologyRevision,
          deviceId: adapter.plan.deviceId,
          deviceName: adapter.plan.deviceName,
          deviceModel: adapter.plan.deviceModel,
          consolePort: adapter.plan.consolePort,
          vlanId: adapter.snapshotVlanId,
          createdAt: this.#now(),
          snapshot: runningConfiguration,
        });
        const details = {
          configurationPath: this.#snapshot.configurationPath,
          metadataPath: this.#snapshot.metadataPath,
          sha256: this.#snapshot.sha256,
          bytes: this.#snapshot.bytes,
        };
        this.recordStage("snapshot", "succeeded", details);
        this.setJournalStage("snapshot", "succeeded", details);
      } catch (error) {
        return await this.finishSnapshotFailure(error, adapter.plan);
      }

      this.setJournalStage("apply", "running");
      this.#transactionLogPath = await this.writeTransactionJournal(
        "running",
        "apply",
        this.#snapshot,
      );
      applied = await adapter.apply(context);
      const applyVerified = adapter.applySucceeded(applied);
      this.recordStage(
        "apply",
        applyVerified ? "succeeded" : "failed",
        adapter.applyDetails(applied),
      );
      this.setJournalStage(
        "apply",
        applyVerified ? "succeeded" : "failed",
        adapter.applyDetails(applied),
      );

      if (!applyVerified) {
        return await this.finishApplyFailure(
          adapter,
          context,
          applied,
          adapter.applyError(applied),
          false,
        );
      }

      this.setJournalStage("readback", "running");
      this.#transactionLogPath = await this.writeTransactionJournal(
        "running",
        "readback",
        this.#snapshot,
      );
      const readback = adapter.readback(context, applied);
      if (!readback.verified) {
        return await this.finishApplyFailure(
          adapter,
          context,
          applied,
          adapter.applyError(applied) ?? {
            code: "CHANGE_PRECONDITION_FAILED",
            message: "The device readback did not match the requested state.",
            details: readback.details,
          },
          true,
          readback.details,
        );
      }
      this.recordStage("readback", "succeeded", readback.details);
      this.setJournalStage("readback", "succeeded", readback.details);

      if (this.#persistPolicy === "apply_without_save") {
        const skippedDetails = {
          reason: "persistPolicy=apply_without_save",
          suggestedTool: "save_device_config",
        };
        this.recordStage("save", "skipped", skippedDetails);
        this.setJournalStage("save", "skipped", skippedDetails);
        this.recordStage("final_verify", "skipped", skippedDetails);
        this.setJournalStage("final_verify", "skipped", skippedDetails);
        this.#journal.error = null;
        this.#transactionLogPath = await this.writeTransactionJournal(
          "committed",
          null,
          this.#snapshot,
        );
        return {
          phase: "committed",
          status: "committed",
          snapshot: this.#snapshot,
          transactionLogPath: this.#transactionLogPath,
          transaction: transactionProjection(
            this.#stages,
            "committed",
            {
              policy: this.#persistPolicy,
              saved: false,
              inSync: false,
            },
          ),
          applied,
          persistence: null,
          rollback: null,
          recovery: null,
          error: null,
          errorField: null,
          persistPolicy: this.#persistPolicy,
          saved: false,
          inSync: false,
        };
      }

      this.setJournalStage("save", "running");
      this.#transactionLogPath = await this.writeTransactionJournal(
        "running",
        "save",
        this.#snapshot,
      );
      try {
        persistence = await adapter.save(context, applied);
      } catch (error) {
        const appError = asAppError(error);
        return await this.finishCommitFailure(
          adapter,
          context,
          applied,
          null,
          "save",
          appError,
          "saveError",
        );
      }
      if (!adapter.saveSucceeded(persistence)) {
        return await this.finishCommitFailure(
          adapter,
          context,
          applied,
          persistence,
          "save",
          adapter.saveError(persistence) ?? {
            code: "CONFIGURATION_SAVE_FAILED",
            message: "The configuration save did not verify.",
            details: adapter.saveDetails(persistence),
          },
          "saveError",
        );
      }
      this.recordStage("save", "succeeded", adapter.saveDetails(persistence));
      this.setJournalStage("save", "succeeded");

      this.setJournalStage("final_verify", "running");
      this.#transactionLogPath = await this.writeTransactionJournal(
        "running",
        "final_verify",
        this.#snapshot,
      );
      let finalVerification;
      try {
        finalVerification = await adapter.finalVerify(context, applied, persistence);
      } catch (error) {
        return await this.finishCommitFailure(
          adapter,
          context,
          applied,
          persistence,
          "final_verify",
          asAppError(error),
          "finalVerificationError",
        );
      }
      if (!finalVerification.verified) {
        return await this.finishCommitFailure(
          adapter,
          context,
          applied,
          persistence,
          "final_verify",
          {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "Final running and startup configuration verification failed.",
            details: finalVerification.details,
          },
          "finalVerificationError",
        );
      }
      this.recordStage(
        "final_verify",
        "succeeded",
        finalVerification.details,
      );
      this.setJournalStage(
        "final_verify",
        "succeeded",
        finalVerification.details,
      );

      this.#journal.error = null;
      this.#transactionLogPath = await this.writeTransactionJournal(
        "committed",
        null,
        this.#snapshot,
      );
      return {
        phase: "committed",
        status: "committed",
        snapshot: this.#snapshot,
        transactionLogPath: this.#transactionLogPath,
        transaction: transactionProjection(this.#stages, "committed", {
          policy: this.#persistPolicy,
          saved: true,
          inSync: true,
        }),
        applied,
        persistence,
        rollback: null,
        recovery: null,
        error: null,
        errorField: null,
        persistPolicy: this.#persistPolicy,
        saved: true,
        inSync: true,
      };
    } catch (error) {
      const appError = asAppError(error);
      // A terminal write never changes the verified device outcome.
      if (this.#journal.status !== "running") throw appError;
      const stage = this.#journal.currentStage;
      let outcome: TransactionStatus = this.#snapshot ? "rollback_failed" : "not_committed";
      if (appError.code === "CONFIGURATION_JOURNAL_FAILED") {
        // The stage marker is durably written before its device operation.
        outcome = "not_committed";
        try {
          if (context !== null && stage === "final_verify") {
            outcome = adapter.recoveryStatus(await adapter.recover(context));
          } else if (context !== null && (stage === "readback" || stage === "save")) {
            outcome = adapter.rollbackSucceeded(await adapter.rollback(context))
              ? "rolled_back" : "rollback_failed";
          }
        } catch (recoveryError) {
          outcome = "rollback_failed";
          appError.details.recoveryError = asAppError(recoveryError).code;
        }
        appError.details.deviceStatus = outcome;
        appError.details.stage = stage;
      }
      if (this.#journal.currentStage) {
        this.setJournalStage(
          this.#journal.currentStage,
          "failed",
          {
            code: appError.code,
            message: appError.message,
          },
        );
      }
      this.#journal.error = {
        code: appError.code,
        message: appError.message,
        details: appError.details,
      };
      try {
        await this.writeTransactionJournal(
          outcome,
          null,
          this.#snapshot,
        );
      } catch {
        // Preserve the original error; the last durable journal state remains traceable.
      }
      throw appError;
    }

    void applied;
    void persistence;
    void context;
    throw new Error("Unreachable transaction state.");
  }

  private initialize<TContext, TApplied, TSaved, TRollback, TRecovery>(
    adapter: TransactionChangeAdapter<
      TContext,
      TApplied,
      TSaved,
      TRollback,
      TRecovery
    >,
  ): void {
    const plan = adapter.plan;
    const startedAt = this.#now().toISOString();
    this.#journal.planId = plan.id;
    this.#journal.kind = plan.kind as ConfigurationTransactionRecord["kind"];
    this.#journal.labId = plan.labId;
    this.#journal.topologyRevision = plan.topologyRevision;
    this.#journal.device = {
      id: plan.deviceId,
      name: plan.deviceName,
      model: plan.deviceModel,
      consolePort: plan.consolePort,
    };
    this.#journal.change = adapter.change;
    this.#journal.startedAt = startedAt;
    this.#journal.updatedAt = startedAt;
  }

  private async finishSnapshotFailure(
    error: unknown,
    plan: BaseStoredConfigurationPlan,
  ): Promise<
    TransactionRunResult<never, never, never, never>
  > {
    const appError = asAppError(error);
    this.recordStage("snapshot", "failed", {
      code: appError.code,
      message: appError.message,
    });
    for (const stage of ["apply", "readback", "save", "final_verify"] as const) {
      this.recordStage(stage, "skipped");
      this.setJournalStage(stage, "skipped");
    }
    this.#journal.error = {
      code: appError.code,
      message: appError.message,
      details: appError.details,
    };
    this.#transactionLogPath = await this.writeTransactionJournal(
      "not_committed",
      null,
      this.#snapshot,
    );
    void plan;
    return {
      phase: "snapshot_failed",
      status: "not_committed",
      snapshot: this.#snapshot,
      transactionLogPath: this.#transactionLogPath,
      transaction: transactionProjection(this.#stages, "not_committed", {
        policy: this.#persistPolicy,
        saved: false,
        inSync: false,
      }),
      applied: null,
      persistence: null,
      rollback: null,
      recovery: null,
      error: {
        code: appError.code,
        message: appError.message,
        details: appError.details,
      },
      errorField: "snapshotError",
      persistPolicy: this.#persistPolicy,
      saved: false,
      inSync: false,
    };
  }

  private async finishApplyFailure<
    TContext,
    TApplied,
    TSaved,
    TRollback,
    TRecovery,
  >(
    adapter: TransactionChangeAdapter<
      TContext,
      TApplied,
      TSaved,
      TRollback,
      TRecovery
    >,
    context: TContext,
    applied: TApplied,
    error: OperationError | null,
    markApplyFailed: boolean,
    details: Record<string, unknown> = {},
  ): Promise<TransactionRunResult<TApplied, TSaved, TRollback, TRecovery>> {
    if (markApplyFailed) {
      this.recordStage("readback", "failed", details);
      this.setJournalStage("readback", "failed", details);
    } else {
      this.recordStage("readback", "failed", {
        observed: details,
      });
      this.setJournalStage("readback", "failed", {
        observed: details,
      });
    }
    const rollback = await adapter.rollback(context);
    this.recordStage("save", "skipped");
    this.recordStage("final_verify", "skipped");
    this.setJournalStage("save", "skipped");
    this.setJournalStage("final_verify", "skipped");
    const status: TransactionStatus = adapter.rollbackSucceeded(rollback)
      ? "rolled_back"
      : "rollback_failed";
    this.#journal.error = error ? { ...error } : null;
    this.#transactionLogPath = await this.writeTransactionJournal(
      status,
      null,
      this.#snapshot,
    );
    return {
      phase: "apply_failed",
      status,
      snapshot: this.#snapshot,
      transactionLogPath: this.#transactionLogPath,
      transaction: transactionProjection(this.#stages, status, {
        policy: this.#persistPolicy,
        saved: false,
        inSync: false,
      }),
      applied,
      persistence: null,
      rollback,
      recovery: null,
      error,
      errorField: null,
      persistPolicy: this.#persistPolicy,
      saved: false,
      inSync: false,
    };
  }

  private async finishCommitFailure<
    TContext,
    TApplied,
    TSaved,
    TRollback,
    TRecovery,
  >(
    adapter: TransactionChangeAdapter<
      TContext,
      TApplied,
      TSaved,
      TRollback,
      TRecovery
    >,
    context: TContext,
    applied: TApplied,
    persistence: TSaved | null,
    failedStage: "save" | "final_verify",
    error: OperationError,
    errorField: "saveError" | "finalVerificationError",
  ): Promise<TransactionRunResult<TApplied, TSaved, TRollback, TRecovery>> {
    this.recordStage(failedStage, "failed", {
      error,
    });
    this.setJournalStage(failedStage, "failed", { error });
    const recovery = await adapter.recover(context);
    const status = adapter.recoveryStatus(recovery);
    if (failedStage === "save") {
      this.recordStage("final_verify", "skipped", {
        reason: error.message,
      });
      this.setJournalStage("final_verify", "skipped", {
        reason: error.message,
      });
    }
    this.#journal.error = { ...error };
    this.#transactionLogPath = await this.writeTransactionJournal(
      status,
      null,
      this.#snapshot,
    );
    return {
      phase: failedStage === "save" ? "save_failed" : "final_verify_failed",
      status,
      snapshot: this.#snapshot,
      transactionLogPath: this.#transactionLogPath,
      transaction: transactionProjection(this.#stages, status, {
        policy: this.#persistPolicy,
        saved: failedStage === "final_verify" && persistence !== null,
        inSync: false,
      }),
      applied,
      persistence,
      rollback: null,
      recovery,
      error,
      errorField,
      persistPolicy: this.#persistPolicy,
      saved: failedStage === "final_verify" && persistence !== null,
      inSync: false,
    };
  }

  private setJournalStage(
    stage: JournalStageName,
    status: JournalStageStatus,
    details: Record<string, unknown> = {},
  ): void {
    this.#journalStages.set(stage, {
      stage,
      status,
      observedAt: this.#now().toISOString(),
      ...(Object.keys(details).length > 0 ? { details } : {}),
    });
  }

  private async writeTransactionJournal(
    status: ConfigurationTransactionRecord["status"],
    currentStage: JournalStageName | null,
    snapshot: ConfigurationSnapshotResult | null = null,
  ): Promise<string> {
    if (!this.#transactionJournal) {
      throw new AppError(
        "CONFIGURATION_JOURNAL_FAILED",
        "No persistent transaction journal is configured; the device was not changed.",
      );
    }
    const now = this.#now().toISOString();
    this.#journal.status = status;
    this.#journal.currentStage = currentStage;
    this.#journal.stages = [...this.#journalStages.values()];
    this.#journal.snapshot = snapshot
      ? {
          configurationPath: snapshot.configurationPath,
          metadataPath: snapshot.metadataPath,
          sha256: snapshot.sha256,
          bytes: snapshot.bytes,
        }
      : this.#journal.snapshot;
    this.#journal.updatedAt = now;
    this.#journal.completedAt = status === "running" ? null : now;
    try {
      return await this.#transactionJournal.write(this.#journal);
    } catch (error) {
      // Retry only the idempotent file write, never the device action.
      if (status !== "running") {
        try {
          return await this.#transactionJournal.write(this.#journal);
        } catch (retryError) {
          error = retryError;
        }
      }
      const appError = asAppError(error);
      throw new AppError(
        "CONFIGURATION_JOURNAL_FAILED",
        "Cannot persist the configuration transaction journal.",
        {
          code: appError.code,
          message: appError.message,
          details: appError.details,
          planId: this.#journal.planId,
          ...(status !== "running" ? {
            deviceStatus: status,
            persistPolicy: this.#persistPolicy,
            operationError: this.#journal.error,
          } : {}),
        },
        { cause: error },
      );
    }
  }

  private recordStage(
    stage: TransactionStageName,
    status: TransactionStageStatus,
    details: Record<string, unknown> = {},
  ): void {
    this.#stages.set(stage, {
      stage,
      status,
      observedAt: this.#now().toISOString(),
      ...(Object.keys(details).length > 0 ? { details } : {}),
    });
  }

  private createJournalStages(): Map<
    JournalStageName,
    ConfigurationTransactionStage
  > {
    const observedAt = this.#now().toISOString();
    return new Map(
      (
        [
          "precheck",
          "snapshot",
          "apply",
          "readback",
          "save",
          "final_verify",
        ] as const
      ).map((stage) => [
        stage,
        {
          stage,
          status: "pending" as const,
          observedAt,
        },
      ]),
    );
  }
}

export class CapturingConfigurationTransactionRunner extends ConfigurationTransactionRunner {
  #captured:
    | {
        adapter: TransactionChangeAdapter<
          unknown,
          unknown,
          unknown,
          unknown,
          unknown
        >;
        context: unknown;
      }
    | null = null;

  override async run<
    TContext,
    TApplied,
    TSaved,
    TRollback,
    TRecovery,
  >(
    adapter: TransactionChangeAdapter<
      TContext,
      TApplied,
      TSaved,
      TRollback,
      TRecovery
    >,
  ): Promise<TransactionRunResult<TApplied, TSaved, TRollback, TRecovery>> {
    this.#captured = null;
    let context: TContext | null = null;
    const capturingAdapter: TransactionChangeAdapter<
      TContext,
      TApplied,
      TSaved,
      TRollback,
      TRecovery
    > = {
      ...adapter,
      async precheck() {
        const checked = await adapter.precheck();
        context = checked.context;
        return checked;
      },
    };
    const result = await super.run(capturingAdapter);
    if (result.phase === "committed" && context !== null) {
      this.#captured = {
        adapter: adapter as TransactionChangeAdapter<
          unknown,
          unknown,
          unknown,
          unknown,
          unknown
        >,
        context,
      };
    }
    return result;
  }

  hasCapturedRollback(): boolean {
    return this.#captured !== null;
  }

  async rollbackCaptured(): Promise<CapturedRollbackResult> {
    const captured = this.#captured;
    if (captured === null) {
      throw new AppError(
        "CHANGE_ROLLBACK_FAILED",
        "The batch transaction has no captured rollback context.",
      );
    }
    this.#captured = null;
    const result = await captured.adapter.rollback(captured.context);
    return {
      result,
      verified: captured.adapter.rollbackSucceeded(result),
    };
  }
}
