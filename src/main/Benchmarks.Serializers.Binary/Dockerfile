# BenchmarkDotNet compiles a harness at run time, so keep the SDK and project sources.
ARG DOTNET_VERSION=10.0
FROM mcr.microsoft.com/dotnet/sdk:${DOTNET_VERSION}
ARG DOTNET_VERSION
ENV TargetFrameworks=net${DOTNET_VERSION}
WORKDIR /suite
COPY --chown=app:app Directory.Build.props Directory.Packages.props ./
COPY --chown=app:app src/main/ src/main/
WORKDIR /suite/src/main/Benchmarks.Serializers.Binary
USER app
RUN dotnet build -c Release -f "$TargetFrameworks"
RUN ln -s "bin/Release/$TargetFrameworks/Benchmarks.Serializers.Binary" benchmark
ENTRYPOINT ["./benchmark"]
CMD ["--filter", "*"]
