using System.Diagnostics.CodeAnalysis;
using Benchmarks.Serializers.Models;
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Configs;
using BenchmarkDotNet.Order;
using Benchmarks.Serializers.Json.Models;

namespace Benchmarks.Serializers.Json.Benchmarks;

[CategoriesColumn, AllStatisticsColumn, Orderer(SummaryOrderPolicy.FastestToSlowest),
 GroupBenchmarksBy(BenchmarkLogicalGroupRule.ByCategory), ExcludeFromCodeCoverage]
public partial class SerializationBenchmark
{
    private SimpleModel[] _simpleModels = [];
    private SimpleSrcGenModel[] _simpleSrcGenModels = [];

    /// <summary>
    ///     Size of generation.
    ///     **NOTE:** Intentionally left public for BenchmarkDotNet Params.
    /// </summary>
    [Params(1, 100, 1000)]
    public int CollectionSize { get; set; }

    /// <summary>
    ///     Setting private fields.
    /// </summary>
    [GlobalSetup]
    public void Setup()
    {
        _simpleModels = SerializerBenchmarkData.Create(CollectionSize);
        _simpleSrcGenModels = Array.ConvertAll(_simpleModels, model => new SimpleSrcGenModel
        {
            TestBool = model.TestBool,
            TestInt = model.TestInt,
            TestString = model.TestString
        });
    }
}