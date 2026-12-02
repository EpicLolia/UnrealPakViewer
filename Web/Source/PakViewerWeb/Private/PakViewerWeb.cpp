#include "IO/IoStore.h"
#include <emscripten/emscripten.h>
#include <cstdio>

// Core requires a project name in monolithic builds. This reader has no EngineLoop.
TCHAR GInternalProjectName[64] = TEXT("PakViewerWeb");

// Each call consumes bytes copied by the SDK. No session, file handle or JS object is retained.
namespace
{
    constexpr uint32 PageSize = 100;
    FIoStoreTocHeader Header;
    FIoChunkId Ids[PageSize];
    FIoOffsetAndLength Ranges[PageSize];
    char Result[384];
}

extern "C"
{
    EMSCRIPTEN_KEEPALIVE void* HeaderBuffer() { return &Header; }
    EMSCRIPTEN_KEEPALIVE void* IdBuffer() { return Ids; }
    EMSCRIPTEN_KEEPALIVE void* RangeBuffer() { return Ranges; }
    EMSCRIPTEN_KEEPALIVE uint32 HeaderBytes() { return sizeof(Header); }

    EMSCRIPTEN_KEEPALIVE const char* ReadHeader(double FileSize)
    {
        if (!Header.CheckMagic())
            return R"({"error":"Invalid IoStore magic."})";
        if (Header.Version < uint8(EIoStoreTocVersion::DirectoryIndex) ||
            Header.Version > uint8(EIoStoreTocVersion::Latest) ||
            Header.TocHeaderSize != sizeof(Header) ||
            Header.TocCompressedBlockEntrySize != sizeof(FIoStoreTocCompressedBlockEntry))
            return R"({"error":"Unsupported IoStore TOC layout."})";

        const uint64 End = sizeof(Header) + uint64(Header.TocEntryCount) * (sizeof(Ids[0]) + sizeof(Ranges[0]));
        if (double(End) > FileSize)
            return R"({"error":"Truncated chunk index."})";
        std::snprintf(Result, sizeof(Result),
            R"({"version":%u,"chunkCount":%u,"idBytes":%u,"rangeBytes":%u,"pageSize":%u})",
            unsigned(Header.Version), Header.TocEntryCount, unsigned(sizeof(Ids[0])), unsigned(sizeof(Ranges[0])), PageSize);
        return Result;
    }

    EMSCRIPTEN_KEEPALIVE const char* ReadChunk(uint32 Slot)
    {
        if (Slot >= PageSize)
            return R"({"error":"Invalid chunk slot."})";
        FString Id;
        Ids[Slot].ToString(Id);
        std::snprintf(Result, sizeof(Result),
            R"({"id":"%s","type":%u,"offset":%llu,"size":%llu})",
            TCHAR_TO_UTF8(*Id), unsigned(Ids[Slot].GetChunkType()),
            static_cast<unsigned long long>(Ranges[Slot].GetOffset()),
            static_cast<unsigned long long>(Ranges[Slot].GetLength()));
        return Result;
    }
}

int main() { return 0; }
