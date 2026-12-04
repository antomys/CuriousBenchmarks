using Benchmarks.Serializers.Json.Models;
using JsonSrcGen;

namespace Benchmarks.Serializers.Json;

public partial class Serializers
{
    // A generated converter owns mutable working buffers.
    [ThreadStatic]
    private static JsonConverter? _converter;

    private static JsonConverter Converter => _converter ??= new JsonConverter();

    // JsonSrcGen reuses the passed array only when its length equals the parsed element count (non-empty payloads),
    // otherwise it allocates a fresh one. A zero-length array is therefore never written to, so sharing it is safe
    // and avoids a per-call allocation inside the measured method.
    private readonly static SimpleSrcGenModel[] EmptyDestination = Array.Empty<SimpleSrcGenModel>();

    /// <summary>
    ///     Serializes with <see cref="JsonConverter" /> to string.
    /// </summary>
    /// <returns>
    ///     <see cref="SimpleSrcGenModel" />
    /// </returns>
    public static SimpleSrcGenModel?[]? JsonSrcGenDeserializeSimpleString(string testString)
    {
        return Converter.FromJson(EmptyDestination, testString);
    }

    /// <summary>
    ///     Serializes with <see cref="JsonConverter" />.
    /// </summary>
    /// <returns>
    ///     <see cref="SimpleSrcGenModel" />
    /// </returns>
    public static SimpleSrcGenModel?[]? JsonSrcGenDeserializeSimpleByte(byte[] testBytes)
    {
        return Converter.FromJson(EmptyDestination, testBytes);
    }

    /// <summary>
    ///     Serializes with <see cref="JsonConverter" /> to string.
    /// </summary>
    /// <param name="simpleSrcGenModels"></param>
    /// <returns>
    ///     <see cref="string" />
    /// </returns>
    public static string JsonSrcGenSerializeSimpleString(SimpleSrcGenModel[] simpleSrcGenModels)
    {
        return Converter.ToJson(simpleSrcGenModels).ToString();
    }

    /// <summary>
    ///     Serializes with <see cref="JsonConverter" />.
    /// </summary>
    /// <returns>
    ///     <see cref="string" />
    /// </returns>
    public static byte[] JsonSrcGenSerializeSimpleByte(SimpleSrcGenModel[] simpleSrcGenModels)
    {
        return Converter.ToJsonUtf8(simpleSrcGenModels).ToArray();
    }
}