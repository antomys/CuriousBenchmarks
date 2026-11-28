using Benchmarks.Serializers;
using Benchmarks.Serializers.Models;
using BenchmarkDotNet.Attributes;

namespace Benchmarks.Serializers.Json.Benchmarks;

public partial class DeserializationBenchmark
{
    // Jil 2.17.0 typed deserialization is unsupported on .NET 9+: InlineDeserializer<T> static ctor throws
    // AmbiguousMatchException for TimeSpan.FromSeconds(Int64), so [Benchmark] is applied only below .NET 9.
    [BenchmarkCategory(Group.DeserializationString)]
#if !NET9_0_OR_GREATER
    [Benchmark]
#endif
    public ICollection<SimpleModel> JilString()
    {
        return Serializers.JilDeserialize<SimpleModel>(_testString);
    }

    // Jil 2.17.0 typed deserialization is unsupported on .NET 9+: InlineDeserializer<T> static ctor throws
    // AmbiguousMatchException for TimeSpan.FromSeconds(Int64), so [Benchmark] is applied only below .NET 9.
    [BenchmarkCategory(Group.DeserializationByte)]
#if !NET9_0_OR_GREATER
    [Benchmark]
#endif
    public ICollection<SimpleModel> JilBytes()
    {
        return Serializers.JilDeserializeBytes<SimpleModel>(_testBytes);
    }
}