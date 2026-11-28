using Benchmarks.Serializers;
using Benchmarks.Serializers.Models;
using BenchmarkDotNet.Attributes;

namespace Benchmarks.Serializers.Json.Benchmarks;

// On .NET 9+ these cases run against a build-time patched Jil 2.17.0 (a dead TimeSpan.FromSeconds reflection
// lookup in a static initializer is replaced by null); see src/main/Benchmarks.Serializers/Build/Jil.Net9Patch.targets.
// The patch runs once at type initialization and does not touch the measured deserialization path.
public partial class DeserializationBenchmark
{
    [BenchmarkCategory(Group.DeserializationString)]
    [Benchmark]
    public ICollection<SimpleModel> JilString()
    {
        return Serializers.JilDeserialize<SimpleModel>(_testString);
    }

    [BenchmarkCategory(Group.DeserializationByte)]
    [Benchmark]
    public ICollection<SimpleModel> JilBytes()
    {
        return Serializers.JilDeserializeBytes<SimpleModel>(_testBytes);
    }
}
