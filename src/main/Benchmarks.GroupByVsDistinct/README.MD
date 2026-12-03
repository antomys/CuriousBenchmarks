# Comparing `GroupBy()` with `Distinct()`

## Table of contents

* [Reasons and introduction](#reasons-and-introduction)
* [Machine information](#machine-information)
* [Benchmarks](#benchmarks)
* [Conclusions](#conclusions)

<a name="reasons-and-introduction"></a>

## Reasons and introduction

The benchmark deduplicates `InnerTestModelId` values from a list of `SimpleModel` items. Each unique key then maps to the same `InnerModel` through a lookup of a fixed dictionary key. The contenders:

1. **GroupBy + Select**
2. **DistinctBy + Select**
3. **Select → Distinct → Select**

<a name="machine-information"></a>

## Machine information

```ini
BenchmarkDotNet v0.15.1, Windows 11 (10.0.26100.4351/24H2/2024Update/HudsonValley)
Unknown processor
.NET SDK 9.0.301
  [Host]     : .NET 9.0.6 (9.0.625.26613), X64 RyuJIT AVX2
  DefaultJob : .NET 9.0.6 (9.0.625.26613), X64 RyuJIT AVX2
```

<a name="benchmarks"></a>

## Benchmarks

The current setup appends two batches of `GenerationSize` records, so the input list has `2 × GenerationSize` items. The second batch repeats one key. The tables keep the size values recorded with the historical runs.

### Recorded size: 10

| Method             | Mean (ns) |   Ops/sec | Allocated (B) | Ratio vs GroupBy |
| ------------------ | --------: | --------: | ------------: | ---------------: |
| **DistinctTake**   |     485.1 | 2,061,392 |           936 |             0.65 |
| **DistinctByTake** |     548.7 | 1,822,452 |           936 |             0.73 |
| **GroupByTake**    |     748.0 | 1,336,814 |         1,840 |             1.00 |

### Recorded size: 10,000

| Method             |   Mean (ns) | Ops/sec | Allocated (B) | Ratio vs GroupBy |
| ------------------ | ----------: | ------: | ------------: | ---------------: |
| **DistinctTake**   |   578,432.0 |   1,729 |       673,457 |             0.30 |
| **DistinctByTake** |   608,348.2 |   1,644 |       673,476 |             0.31 |
| **GroupByTake**    | 1,949,810.4 |     513 |     1,405,293 |             1.00 |

<a name="conclusions"></a>

## Conclusions

`DistinctTake` has the lowest recorded time in both tables. At size 10 it ties with `DistinctByTake` for the fewest allocated bytes (936 B). A workload that looks up a different model for each key should be measured with a dictionary populated from those input keys.
