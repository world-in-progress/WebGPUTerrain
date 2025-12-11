struct VSOut {
    @builtin(position) position: vec4<f32>,
};

struct BlockParams {
    blockSize: u32,
};

@group(0) @binding(0)
var caseTex: texture_2d<u32>;

@group(0) @binding(1)
var<uniform> params: BlockParams;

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

// 简单哈希生成可区分的颜色
fn hashColor(id: u32) -> vec3<f32> {
    let x = fract(sin(f32(id) * 12.9898) * 43758.5453);
    let y = fract(sin(f32(id) * 78.233) * 96234.123);
    let z = fract(sin(f32(id) * 37.719) * 12345.678);
    return vec3<f32>(x, y, z);
}

@fragment
fn fsMain(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
    let dims = textureDimensions(caseTex);
    let bs = f32(params.blockSize);
    // 防止除零
    if (bs <= 0.0) {
        discard;
    }

    let bx = u32(floor(fragCoord.x / bs));
    let by = u32(floor(fragCoord.y / bs));

    // 计算 block id，确保与 compute 分块一致
    let blocksPerRow = u32(ceil(f32(dims.x) / bs));
    let blockId = by * blocksPerRow + bx;

    let color = hashColor(blockId);
    // 半透明叠加
    return vec4<f32>(color * 0.5, 0.5);
}
