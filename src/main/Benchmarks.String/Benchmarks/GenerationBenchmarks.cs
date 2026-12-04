using System.Diagnostics.CodeAnalysis;
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Configs;
using BenchmarkDotNet.Order;
using Benchmarks.String.Services;
using MlkPwgen;

namespace Benchmarks.String.Benchmarks;

/// <summary>
///     String generation benchmarks.
/// </summary>
[CategoriesColumn, AllStatisticsColumn, Orderer(SummaryOrderPolicy.FastestToSlowest),
 GroupBenchmarksBy(BenchmarkLogicalGroupRule.ByCategory), MarkdownExporterAttribute.GitHub, CsvMeasurementsExporter, ExcludeFromCodeCoverage]
public class GenerationBenchmarks
{
    /// <summary>
    ///     Parameter for models count.
    ///     **NOTE:** Intentionally left public for BenchmarkDotNet Params.
    /// </summary>
    [Params(10, 100, 1000, 10000, 100000)]
    public int GenSize { get; set; }

    /// <summary>
    ///     Gets random string using original method + string.Create.
    /// </summary>
    [Benchmark(Baseline = true)]
    public string OriginalRandomString()
    {
        return GenerationService.GetUniqueOriginal(GenSize);
    }

    /// <summary>
    ///     Gets random string using new method.
    /// </summary>
    [Benchmark]
    public string HashSetRandomString()
    {
        return GenerationService.GetUniqueHashSet(GenSize);
    }

    /// <summary>
    ///     Gets random string using new method with SpanOwner.
    /// </summary>
    [Benchmark]
    public string SpanOwnerRandomString()
    {
        return GenerationService.GetUniqueSpanOwner(GenSize);
    }

    /// <summary>
    ///     Gets random string using new method with ArrayPool.
    /// </summary>
    [Benchmark]
    public string ArrayPoolRandomString()
    {
        return GenerationService.GetUniqueArrayPool(GenSize);
    }

    /// <summary>
    ///     Gets random string using external library created by MlkPwger.
    /// </summary>
    [Benchmark]
    public string CryptoMlkPwgerString()
    {
        return PasswordGenerator.Generate(GenSize);
    }
}