@group(0) @binding(0)
var<storage, read> validBlockIndex: array<u32>;  // 一维：length = blocksPerRow * blocksPerCol

@group(0) @binding(1)
var<storage, read_write> blockIndexBuffer: array<u32>;  // 输出：有效的 block 索引

@group(0) @binding(2)
var<storage, read_write> blockCount: atomic<u32>;  // 原子计数器：有效 block 数量

struct BlockParams {
    blockSize: u32,
    blocksPerRow: u32,
};

@group(0) @binding(3)
var<uniform> blockParams: BlockParams;

@compute @workgroup_size(1, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let blockX = gid.x;
    let blockY = gid.y;
    let blocksPerRow = blockParams.blocksPerRow;

    // bounds check
    if (blockX >= blocksPerRow) {
        return;
    }
    let blockIndex = blockY * blocksPerRow + blockX;
    if (blockIndex >= arrayLength(&validBlockIndex)) {
        return;
    }

    let flag: u32 = validBlockIndex[blockIndex];
    if (flag == 1u) {
        let outIdx = atomicAdd(&blockCount, 1u);
        if (outIdx < arrayLength(&blockIndexBuffer)) {
            blockIndexBuffer[outIdx] = blockIndex;
        }
    }
}

