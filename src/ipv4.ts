export interface Ipv4Network {
  ipAddress: string;
  prefixLength: number;
  subnetMask: string;
  networkAddress: string;
  broadcastAddress: string;
  network: number;
  broadcast: number;
}

export function validateUnicastIpv4ForPrefix(
  ipAddress: string,
  prefixLength: number,
): string | null {
  const address = parseIpv4(ipAddress);
  if (address === null) {
    return "ipAddress must be a canonical dotted-decimal IPv4 address.";
  }
  if (!Number.isInteger(prefixLength) || prefixLength < 1 || prefixLength > 30) {
    return "prefixLength must be an integer from 1 through 30.";
  }
  const hostError = validateUnicastIpv4Address(ipAddress);
  if (hostError) {
    return hostError;
  }
  const network = ipv4NetworkFromNumber(address, prefixLength);
  if (address === network.network) {
    return "ipAddress must not be the network address for the supplied prefix.";
  }
  if (address === network.broadcast) {
    return "ipAddress must not be the broadcast address for the supplied prefix.";
  }
  return null;
}

export function validateUnicastIpv4Address(ipAddress: string): string | null {
  const address = parseIpv4(ipAddress);
  if (address === null) {
    return "Address must be a canonical dotted-decimal IPv4 address.";
  }
  const firstOctet = address >>> 24;
  if (firstOctet === 0) {
    return "Address must not use the 0.0.0.0/8 range.";
  }
  if (firstOctet === 127) {
    return "Address must not use the 127.0.0.0/8 loopback range.";
  }
  if (firstOctet >= 224) {
    return "Address must be unicast, not multicast or reserved space.";
  }
  return null;
}

export function validateIpv4NetworkAddress(
  destination: string,
  prefixLength: number,
): string | null {
  if (!Number.isInteger(prefixLength) || prefixLength < 1 || prefixLength > 32) {
    return "prefixLength must be an integer from 1 through 32.";
  }
  if (parseIpv4(destination) === null) {
    return "destination must be a canonical dotted-decimal IPv4 network address.";
  }
  if (ipv4Network(destination, prefixLength).networkAddress !== destination) {
    return "destination must have all host bits set to zero for prefixLength.";
  }
  return null;
}

export function ipv4Network(
  ipAddress: string,
  prefixLength: number,
): Ipv4Network {
  const address = parseIpv4(ipAddress);
  if (address === null) {
    throw new Error(`Invalid IPv4 address: ${ipAddress}`);
  }
  const network = ipv4NetworkFromNumber(address, prefixLength);
  return {
    ipAddress,
    prefixLength,
    subnetMask: addressFromNumber(network.mask),
    networkAddress: addressFromNumber(network.network),
    broadcastAddress: addressFromNumber(network.broadcast),
    network: network.network,
    broadcast: network.broadcast,
  };
}

export function ipv4NetworksOverlap(
  left: Pick<Ipv4Network, "network" | "broadcast">,
  right: Pick<Ipv4Network, "network" | "broadcast">,
): boolean {
  return left.network <= right.broadcast && right.network <= left.broadcast;
}

export function subnetMaskFromPrefix(prefixLength: number): string {
  return addressFromNumber(ipv4MaskFromPrefix(prefixLength));
}

export function wildcardFromPrefix(prefixLength: number): string {
  return addressFromNumber((~ipv4MaskFromPrefix(prefixLength)) >>> 0);
}

export function prefixFromWildcard(wildcard: string): number | null {
  const value = parseIpv4(wildcard);
  return value === null
    ? null
    : ipv4PrefixFromMask(addressFromNumber((~value) >>> 0));
}

export function normalizeOspfAreaId(areaId: string | number): string | null {
  if (typeof areaId === "number") {
    return Number.isInteger(areaId) && areaId >= 0 && areaId <= 0xffffffff
      ? addressFromNumber(areaId)
      : null;
  }
  const parsed = parseIpv4(areaId);
  return parsed === null ? null : addressFromNumber(parsed);
}

export function ipv4PrefixFromMask(subnetMask: string): number | null {
  const mask = parseIpv4(subnetMask);
  if (mask === null) {
    return null;
  }
  let prefixLength = 0;
  for (let bit = 31; bit >= 0; bit -= 1) {
    if ((mask & (1 << bit)) === 0) {
      break;
    }
    prefixLength += 1;
  }
  return mask === ipv4MaskFromPrefix(prefixLength) ? prefixLength : null;
}

function parseIpv4(value: string): number | null {
  const parts = value.split(".");
  if (parts.length !== 4) {
    return null;
  }
  let address = 0;
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet > 255) {
      return null;
    }
    address = ((address << 8) | octet) >>> 0;
  }
  return address;
}

function ipv4MaskFromPrefix(prefixLength: number): number {
  return prefixLength === 0
    ? 0
    : (0xffffffff << (32 - prefixLength)) >>> 0;
}

function ipv4NetworkFromNumber(
  address: number,
  prefixLength: number,
): { network: number; broadcast: number; mask: number } {
  const mask = ipv4MaskFromPrefix(prefixLength);
  const network = (address & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  return { network, broadcast, mask };
}

function addressFromNumber(value: number): string {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ].join(".");
}
