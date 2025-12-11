struct VSOut {
    @builtin(position) position: vec4<f32>,
};

@group(0) @binding(0)
var msResultTex: texture_2d<u32>;  // MSResultTexture，格式为 rgba16uint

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

@fragment
fn fsMain(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
    // 采样 MSResultTexture，获取 marching squares case 值
    let coord = vec2<i32>(fragCoord.xy);
    let caseVal: u32 = textureLoad(msResultTex, coord, 0).r;
    
    // 将 case 值（0-15）归一化到 0-1 范围，作为红色通道显示
    let r = f32(caseVal) / 15.0;
    
    return vec4<f32>(r, 0.0, 0.0, 1.0);
}

