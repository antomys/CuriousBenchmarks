using System.Diagnostics.CodeAnalysis;
using System.Text;
using Benchmarks.Serializers.Models;
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Configs;
using BenchmarkDotNet.Order;

namespace Benchmarks.Serializers.Json.Benchmarks;

[CategoriesColumn,
 AllStatisticsColumn,
 Orderer(SummaryOrderPolicy.FastestToSlowest),
 GroupBenchmarksBy(BenchmarkLogicalGroupRule.ByCategory), ExcludeFromCodeCoverage]
public partial class DeserializationBenchmark
{
    private byte[] _testBytes = [];

    private string _testString = string.Empty;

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
        var models = SerializerBenchmarkData.Create(CollectionSize);

        var sb = new StringBuilder();
        sb.Append('[');
        for (var i = 0; i < models.Length; i++)
        {
            if (i > 0) sb.Append(',');
            sb.Append(models[i]);
        }
        sb.Append(']');

        _testString = sb.ToString();
        _testBytes = Encoding.UTF8.GetBytes(_testString);
    }
}