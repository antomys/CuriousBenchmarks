using BenchmarkDotNet.Configs;
using BenchmarkDotNet.Diagnosers;

[assembly: Benchmarks.AllocationBenchmarkConfig]

namespace Benchmarks;

[AttributeUsage(AttributeTargets.Assembly)]
internal sealed class AllocationBenchmarkConfigAttribute : Attribute, IConfigSource
{
    public IConfig Config { get; } = ManualConfig.CreateEmpty().AddDiagnoser(MemoryDiagnoser.Default);
}
