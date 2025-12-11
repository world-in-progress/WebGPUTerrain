struct VSOut {
    @builtin(position) pos: vec4f,
};

@group(0) @binding(0)
var<storage, read> vertices: array<array<vec2f, 500>>;

@group(0) @binding(1)
var<storage, read> contourMeta: array<array<u32, 50>>;

fn nan() -> f32 {
    let a = 0.0;
    let b = 0.0;
    return a / b;
}

@vertex
fn vsMain(
    @builtin(instance_index) iid : u32,
    @builtin(vertex_index) vid : u32,
) -> VSOut {

    let attributes : vec2f = vertices[iid][vid];
    let meta0 : u32 = contourMeta[iid][0];

    var out: VSOut;
    out.pos = vec4f(attributes, 0.0, 1.0);
    out.pos.y += f32(meta0) * 0.0;
    if (all(out.pos.xy == vec2f(0.0))) {
        out.pos.z = nan();
    }

    return out;
}

@fragment
fn fsMain(
    in : VSOut,
) -> @location(0) vec4f {

    return vec4f(0.5, 0.5, 0.5, 0.5);
}