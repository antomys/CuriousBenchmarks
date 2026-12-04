using System.Reflection;
using System.Text.Json;
using BenchmarkDotNet.Engines;
using Benchmarks.DynamicPredicateParser;
using Benchmarks.Flattening;
using Benchmarks.QueryBuilder.Benchmarks;
using Benchmarks.SortArrayByArray;
using Benchmarks.String.Benchmarks;

namespace Benchmarks.Tests.Unit;

/// <summary>
///     BenchmarkDotNet starts one process per benchmark and runs the global setup in each of them.
///     Methods and legs are comparable only when every setup produces the same input.
/// </summary>
public sealed class BenchmarkInputTests
{
    private static readonly Dictionary<string, Func<object>> Benchmarks = new()
    {
        ["ContainsChar"] = () => Prepare(new ContainsCharBenchmarks(), b => b.Setup()),
        ["SingleDash, short"] = () => Prepare(new SingleDashStringBenchmarks { IsStack = false }, b => b.Setup()),
        ["SingleLink, long"] = () => Prepare(new SingleLinkStringBenchmarks { IsStack = true }, b => b.Setup()),
        ["Dash, short"] = () => Prepare(new DashStringBenchmarks { IsStack = true, Values = 10 }, b => b.Setup()),
        ["Link, long"] = () => Prepare(new LinkStringBenchmarks { IsStack = false, Values = 10 }, b => b.Setup()),
        ["Interpolation"] = () => Prepare(new InterpolationBenchmarks { OperationsCount = 10 }, b => b.Setup()),
        ["Sort"] = () => Prepare(new SortBenchmarks { Size = 10 }, b => b.Setup()),
        ["QueryBuilder"] = () => Prepare(new QueryBuilderBenchmarks { QueryCount = 5 }, b => b.Setup()),
        ["Flattening"] = () => Prepare(new FlatBenchmarks(), b => b.Setup()),
        ["Parser"] = () => Prepare(new ParserBenchmarks { GenerationSize = 100 }, b => b.Setup())
    };

    public static TheoryData<string> Names => new(Benchmarks.Keys);

    [Theory, MemberData(nameof(Names))]
    public void Setup_ProducesTheSameInputEveryTime(string name)
    {
        var first = Snapshot(Benchmarks[name]());
        var second = Snapshot(Benchmarks[name]());

        Assert.NotEmpty(first);
        Assert.Equal(first, second);
    }

    private static T Prepare<T>(T benchmark, Action<T> setup)
    {
        setup(benchmark);

        return benchmark;
    }

    /// <summary>
    ///     Every field of the benchmark class and its base classes, serialized. Static fields are read right after the
    ///     setup that assigned them.
    /// </summary>
    private static string Snapshot(object benchmark)
    {
        const BindingFlags flags = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly;
        var fields = new SortedDictionary<string, string>(StringComparer.Ordinal);

        for (var type = benchmark.GetType(); type is not null && type != typeof(object); type = type.BaseType)
        {
            foreach (var field in type.GetFields(flags))
            {
                if (field.IsLiteral || field.FieldType == typeof(Consumer)) continue;

                fields[$"{type.Name}.{field.Name}"] = JsonSerializer.Serialize(field.GetValue(field.IsStatic ? null : benchmark));
            }
        }

        return string.Join(Environment.NewLine, fields.Select(pair => $"{pair.Key}={pair.Value}"));
    }
}
