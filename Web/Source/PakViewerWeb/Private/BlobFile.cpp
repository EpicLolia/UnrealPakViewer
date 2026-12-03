// Read-only WasmFS files backed by user-selected Blob URLs. Reads run on UE
// worker threads; the DOM never blocks and a large UCAS stays outside the heap.
#include "backend.h"
#include <emscripten/wasmfs.h>
#include <unistd.h>
#include <algorithm>

EM_JS(int, ReadBlobRange, (const char* url, double start, int size, uint8_t* destination), {
    try {
        var request = new XMLHttpRequest();
        request.open('GET', UTF8ToString(Number(url)), false);
        request.responseType = 'arraybuffer';
        request.setRequestHeader('Range', 'bytes=' + start + '-' + (start + size - 1));
        request.send();
        if (request.status !== 206 || request.response.byteLength !== size) return -1;
        HEAPU8.set(new Uint8Array(request.response), Number(destination));
        return size;
    } catch (e) { return -1; }
});

namespace
{
class FBlobFile final : public wasmfs::DataFile
{
    std::string Url;
    off_t Size;
public:
    FBlobFile(mode_t Mode, wasmfs::Backend* Backend, const std::string& InUrl, off_t InSize)
        : DataFile(Mode, Backend), Url(InUrl), Size(InSize) {}
    off_t getSize() override { return Size; }
    int open(wasmfs::oflags_t) override { return 0; }
    int close() override { return 0; }
    int flush() override { return 0; }
    int setSize(off_t) override { return -EROFS; }
    ssize_t write(const uint8_t*, size_t, off_t) override { return -EROFS; }
    ssize_t read(uint8_t* Dest, size_t Len, off_t Offset) override
    {
        if (Offset < 0) return -EINVAL;
        if (Offset >= Size) return 0;
        Len = std::min(Len, size_t(Size - Offset));
        size_t Done = 0;
        while (Done < Len)
        {
            int Part = int(std::min<size_t>(Len - Done, 4 * 1024 * 1024));
            if (ReadBlobRange(Url.c_str(), double(Offset + Done), Part, Dest + Done) != Part) return -EIO;
            Done += Part;
        }
        return Done;
    }
};

class FBlobBackend final : public wasmfs::Backend
{
public:
    // Registration and createFile run synchronously on the JS runtime thread.
    std::string NextUrl;
    off_t NextSize = 0;
    std::shared_ptr<wasmfs::DataFile> createFile(mode_t Mode) override
    {
        return std::make_shared<FBlobFile>(Mode, this, NextUrl, NextSize);
    }
    std::shared_ptr<wasmfs::Directory> createDirectory(mode_t) override { return {}; }
    std::shared_ptr<wasmfs::Symlink> createSymlink(std::string) override { return {}; }
};
}

extern "C" EMSCRIPTEN_KEEPALIVE int MountBlob(const char* Path, const char* Url, double Size)
{
    static FBlobBackend Backend;
    Backend.NextUrl = Url;
    Backend.NextSize = off_t(Size);
    int Fd = wasmfs_create_file(Path, 0444, reinterpret_cast<::backend_t>(&Backend));
    return Fd < 0 ? Fd : close(Fd);
}
