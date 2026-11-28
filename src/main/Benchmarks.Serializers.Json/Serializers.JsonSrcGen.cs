using Benchmarks.Serializers.Json.Models;
using JsonSrcGen;

namespace Benchmarks.Serializers.Json;

public partial class Serializers
{
    private readonly static JsonConverter JsonConverter = new();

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
        return JsonConverter.FromJson(EmptyDestination, testString);
    }

    /// <summary>
    ///     Serializes with <see cref="JsonConverter" />.
    /// </summary>
    /// <returns>
    ///     <see cref="SimpleSrcGenModel" />
    /// </returns>
    public static SimpleSrcGenModel?[]? JsonSrcGenDeserializeSimpleByte(byte[] testBytes)
    {
        return JsonConverter.FromJson(EmptyDestination, testBytes);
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
        return JsonConverter.ToJson(simpleSrcGenModels).ToString();
    }

    /// <summary>
    ///     Serializes with <see cref="JsonConverter" />.
    /// </summary>
    /// <returns>
    ///     <see cref="string" />
    /// </returns>
    public static byte[] JsonSrcGenSerializeSimpleByte(SimpleSrcGenModel[] simpleSrcGenModels)
    {
        return JsonConverter.ToJsonUtf8(simpleSrcGenModels).ToArray();
    }
}