using System.Text.Json;
using Benchmarks.Serializers.Json.Benchmarks;
using Benchmarks.Serializers.Models;

namespace Benchmarks.Tests.Unit.Benchmark.Serializers.Json;

public sealed class SerializationBenchmarkDataTests
{
    [Theory, InlineData(1), InlineData(100), InlineData(1000)]
    public void BothModelArraysSerializeTheSameSeededValues(int size)
    {
        var benchmark = new SerializationBenchmark { CollectionSize = size };
        benchmark.Setup();

        var expected = Values(SerializerBenchmarkData.Create(size));
        // Read the serialized arrays with the same reader, ignoring JSON property order and formatting.
        var standard = JsonSerializer.Deserialize<SimpleModel[]>(benchmark.SystemTextJsonString())!;
        var sourceGenerated = JsonSerializer.Deserialize<SimpleModel[]>(benchmark.JsonSrcGenString())!;

        Assert.Equal(size, standard.Length);
        Assert.Equal(expected, Values(standard));
        Assert.Equal(Values(standard), Values(sourceGenerated));
    }

    private static (int, string, bool)[] Values(SimpleModel[] models) =>
        Array.ConvertAll(models, model => (model.TestInt, model.TestString, model.TestBool));
}
