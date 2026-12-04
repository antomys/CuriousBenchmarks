using System.Diagnostics.CodeAnalysis;
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Configs;
using BenchmarkDotNet.Engines;
using BenchmarkDotNet.Order;
using Benchmarks.String.Benchmarks.Abstractions;
using Benchmarks.String.Services;

namespace Benchmarks.String.Benchmarks;

/// <summary>
///     Benchmarking building link.
/// </summary>
/// <summary>
///     Base abstraction for benchmarks.
/// </summary>
[CategoriesColumn, AllStatisticsColumn, Orderer(SummaryOrderPolicy.FastestToSlowest),
 GroupBenchmarksBy(BenchmarkLogicalGroupRule.ByParams), MarkdownExporterAttribute.GitHub, CsvMeasurementsExporter, ExcludeFromCodeCoverage]
public class SingleDashStringBenchmarks : BenchmarkBase
{
    /// <summary>
    ///     Dash format with SpanOwner.
    /// </summary>
    [BenchmarkCategory(Group.DashView), Benchmark]
    public string DashFormatSpanOwnerString()
    {
        return SpanOwnerStringService.ToDashFormat(TestStringArray.Values);
    }

    /// <summary>
    ///     Dash format with SpanOwner.
    /// </summary>
    [BenchmarkCategory(Group.DashView), Benchmark]
    public string DashFormatRegexString()
    {
        return RegexStringService.ToDashFormat(TestStringArray.Values);
    }

    /// <summary>
    ///     Dash format with ArrayPool.
    /// </summary>
    [BenchmarkCategory(Group.DashView), Benchmark]
    public string DashFormatArrayPoolString()
    {
        return ArrayPoolStringService.ToDashFormat(TestStringArray.Values);
    }
}