using System.Diagnostics.CodeAnalysis;
using System.Linq.Dynamic.Core;
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Configs;
using BenchmarkDotNet.Engines;
using BenchmarkDotNet.Order;
using Bogus;
using PredicateParser;

namespace Benchmarks.DynamicPredicateParser;

/// <summary>
///     Distinct/GroupBy benchmarks.
/// </summary>
[Config(typeof(PackageConfig))]
[CategoriesColumn, AllStatisticsColumn, Orderer(SummaryOrderPolicy.FastestToSlowest),
 GroupBenchmarksBy(BenchmarkLogicalGroupRule.ByCategory), MarkdownExporterAttribute.GitHub, CsvMeasurementsExporter, RPlotExporter, ExcludeFromCodeCoverage]
public class ParserBenchmarks
{
    // PredicateParser 1.0.0 on NuGet is built without optimizations. Benchmark the distributed
    // binary as-is, and relax BDN's dependency check only for this suite in Release builds.
    public sealed class PackageConfig : ManualConfig
    {
        public PackageConfig()
        {
#if !DEBUG
            Options |= ConfigOptions.DisableOptimizationsValidator;
#endif
        }
    }

    private const string Predicate = "Id==\"id\"&&Number==123";

    private readonly Consumer _consumer = new();
    private TestModel[] _testModels = [];

    /// <summary>
    ///     Size of generation.
    ///     **NOTE:** Intentionally left public for BenchmarkDotNet Params.
    /// </summary>
    [Params(100, 1000, 10000)]
    public int GenerationSize { get; set; }

    // Every benchmark runs in its own process and repeats this setup. A fixed seed gives each one the same input.
    private const int Seed = 20240426;

    /// <summary>
    ///     Setting private fields.
    /// </summary>
    [GlobalSetup]
    public void Setup() => SetupCore(Seed);

    public void SetupWithSeed(int seed) => SetupCore(seed);

    private void SetupCore(int? seed)
    {
        var generator = new Faker<TestModel>()
            .RuleFor(x => x.Id, faker => faker.Random.String2(10))
            .RuleFor(x => x.Number, faker => faker.Random.Int());

        if (seed is int value) generator.UseSeed(value);

        var faker = generator.Generate(GenerationSize - 1);
        
        faker.Add(new TestModel
        {
            Id = "id",
            Number = 123
        });

        _testModels = faker.ToArray();
    }

    /// <summary>
    ///     Testing GroupBy and Take.
    /// </summary>
    [Benchmark(Baseline = true)]
    public TestModel? DynamicCore()
    {
        var predicate = DynamicExpressionParser
            .ParseLambda<TestModel, bool>(
                ParsingConfig.Default,
                createParameterCtor: true,
                Predicate)
            .Compile();

        return _testModels.FirstOrDefault(predicate);
    }
    
    /// <summary>
    ///     Testing GroupBy and Take.
    /// </summary>
    [Benchmark]
    public TestModel? PredicateParser()
    {
        var predicate = PredicateParser<TestModel>.Parse(Predicate).Compile();

        return _testModels.FirstOrDefault(predicate);
    }
}