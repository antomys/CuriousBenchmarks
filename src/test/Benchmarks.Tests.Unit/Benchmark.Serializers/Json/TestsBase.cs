using System.Text;
using System.Text.Json;
using FluentAssertions;
using Benchmarks.Tests.Unit.Benchmark.Serializers.Models;
using Bogus;

namespace Benchmarks.Tests.Unit.Benchmark.Serializers.Json;

/// <summary>
///     Base class with arranged values.
/// </summary>
public static class TestsBase
{
    private const int InternalCount = 10;

    private static readonly TestModel[] TestModels = new Faker<TestModel>()
        .UseSeed(420)
        .RuleFor(testModel => testModel.TestByte, fakerSetter => fakerSetter.Random.Byte())
        .RuleFor(testModel => testModel.TestChar, fakerSetter => fakerSetter.Random.Char('a', 'z'))
        // Dyadic fractions are exact in binary; allow JSON writers to choose their own numeric spelling.
        .RuleFor(testModel => testModel.TestDouble, fakerSetter => fakerSetter.Random.Int(-1023, 1023) / 1024d)
        .RuleFor(testModel => testModel.TestFloat, fakerSetter => fakerSetter.Random.Int(-127, 127) / 128f)
        .RuleFor(testModel => testModel.TestInt, fakerSetter => fakerSetter.Random.Int())
        .RuleFor(testModel => testModel.TestLong, fakerSetter => fakerSetter.Random.Long())
        .RuleFor(testModel => testModel.TestShort, fakerSetter => fakerSetter.Random.Short())
        .RuleFor(testModel => testModel.TestString, fakerSetter => fakerSetter.Random.String2(5, 10))
        .RuleFor(testModel => testModel.TestUInt, fakerSetter => fakerSetter.Random.UInt())
        .RuleFor(testModel => testModel.TestUShort, fakerSetter => fakerSetter.Random.UShort())
        .RuleFor(testModel => testModel.TestULong, fakerSetter => fakerSetter.Random.ULong())
        .Generate(InternalCount)
        .ToArray();

    private readonly static string TestString = BuildString(TestModels);

    /// <summary>
    ///     Gets built constructed string.
    /// </summary>
    /// <returns>built constructed string.</returns>
    public static string GetTestString()
    {
        return TestString;
    }

    /// <summary>
    ///     Gets array of bytes from string value.
    /// </summary>
    /// <returns>Array of bytes from string value.</returns>
    public static byte[] GetTestBytes()
    {
        return Encoding.UTF8.GetBytes(TestString);
    }

    /// <summary>
    ///     Gets List of <see cref="TestModel" />.
    /// </summary>
    /// <returns>List of <see cref="TestModel" />.</returns>
    public static TestModel[] GetTestModels()
    {
        return TestModels;
    }

    // Use an independent JSON reader so matching bugs in a writer and its own reader cannot cancel out.
    internal static void AssertSerializedModels(string json) =>
        JsonSerializer.Deserialize<TestModel[]>(json).Should().BeEquivalentTo(TestModels, options => options.WithStrictOrdering());

    internal static void AssertSerializedModels(ReadOnlySpan<byte> json) =>
        JsonSerializer.Deserialize<TestModel[]>(json).Should().BeEquivalentTo(TestModels, options => options.WithStrictOrdering());

    private static string BuildString(Span<TestModel> testModels)
    {
        var sb = new StringBuilder();
        sb.Append('[');

        for (var i = 0; i < testModels.Length - 1; i++)
        {
            sb.Append(testModels[i]);
            sb.Append(',');
        }

        sb.Append(testModels[^1]);
        sb.Append(']');

        return sb.ToString();
    }
}