using Bogus;

namespace Benchmarks.Serializers.Models;

public static class SerializerBenchmarkData
{
    public static SimpleModel[] Create(int count) => new Faker<SimpleModel>(locale: "en")
        .UseSeed(20240426)
        .RuleFor(model => model.TestBool, faker => faker.Random.Bool())
        .RuleFor(model => model.TestInt, faker => faker.Random.Int())
        .RuleFor(model => model.TestString, faker => faker.Name.FullName())
        .Generate(count)
        .ToArray();
}
