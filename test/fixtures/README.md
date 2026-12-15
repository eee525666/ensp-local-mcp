# Test fixtures

`campus-network.topo` is a self-contained topology fixture for offline and
configuration tests. It intentionally keeps the original Huawei/eNSP sample
characteristics:

- GBK-encoded XML without a BOM;
- 22 devices and 24 parallel-capable links;
- Chinese device names;
- S5700, AR2220, and AC6005 device models.

The fixture contains no local user paths. `.gitattributes` disables text
normalization for the topology so Git clones preserve its GBK bytes.

`config/labs.test.json` points tests at this fixture and uses only repository
relative paths.
