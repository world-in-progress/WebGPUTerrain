struct VSOut {
    @builtin(position) position: vec4<f32>,
};

struct IsoParams {
    isoLevel: f32,    // 等值阈值
};

struct BlockParams {
    blockSize: u32,   // block 尺寸
    blocksPerRow: u32,
};

@group(0) @binding(0)
var srcTex: texture_2d<f32>;            // 输入标量场（尺寸为 (cellsW+1, cellsH+1)）

@group(0) @binding(1)
var<uniform> isoParams: IsoParams;

@group(0) @binding(2)
var<storage, read_write> validBlockIndex: array<u32>;

@group(0) @binding(3)
var<uniform> blockParams: BlockParams;

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VSOut {
    // 全屏三角形
    var pos = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>( 3.0,  1.0),
        vec2<f32>(-1.0,  1.0)
    );
    var out: VSOut;
    out.position = vec4<f32>(pos[vid], 0.0, 1.0);
    return out;
}

fn computeCaseAtCell(cellX: i32, cellY: i32) -> u32 {
    let iso = isoParams.isoLevel;
    let x = cellX;
    let y = cellY;

    // 角点顺序与位序约定：
    // bit0 = bottom-left (x, y)
    // bit1 = bottom-right (x+1, y)
    // bit2 = top-right    (x+1, y+1)
    // bit3 = top-left     (x, y+1)
    let bl = textureLoad(srcTex, vec2<i32>(x, y), 0).r;
    let br = textureLoad(srcTex, vec2<i32>(x + 1, y), 0).r;
    let tr = textureLoad(srcTex, vec2<i32>(x + 1, y + 1), 0).r;
    let tl = textureLoad(srcTex, vec2<i32>(x, y + 1), 0).r;

    var c: u32 = 0u;
    if (bl >= iso) { c |= 1u << 0u; }
    if (br >= iso) { c |= 1u << 1u; }
    if (tr >= iso) { c |= 1u << 2u; }
    if (tl >= iso) { c |= 1u << 3u; }
    return c;
}

@fragment
fn fsMain(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<u32> {
    // 目标渲染纹理的尺寸应为 (cellsW, cellsH)
    // 直接用像素坐标作为 cell 索引
    let cx = i32(fragCoord.x);
    let cy = i32(fragCoord.y);

    // 注意：某些实现会在边界外也调用 fragment，视口/裁剪应保证范围
    let caseVal: u32 = computeCaseAtCell(cx, cy);

    // 标记 block 有效性：case 值不是 0 或 15
    if (caseVal != 0u && caseVal != 15u) {
        let blockX = u32(fragCoord.x) / blockParams.blockSize;
        let blockY = u32(fragCoord.y) / blockParams.blockSize;
        let blockIndex = blockY * blockParams.blocksPerRow + blockX;
        if (blockIndex < arrayLength(&validBlockIndex)) {
            validBlockIndex[blockIndex] = 1u;
        }
    }

    return vec4(caseVal, 0u, 0u, 1u);
}

