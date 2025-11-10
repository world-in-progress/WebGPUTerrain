struct VSOut {
    @builtin(position) pos: vec4f,
};

@group(0) @binding(0)
var<storage, read> vertices: array<array<vec2f, 500>>;

@vertex
fn vsMain(
    @builtin(instance_index) iid : u32,
    @builtin(vertex_index) vid : u32,
) -> VSOut {

    let attributes : vec2f = vertices[iid][vid];

    var out: VSOut;
    out.pos = vec4f(attributes, 0.0, 1.0);

    return out;
}

@fragment
fn fsMain(
    in : VSOut,
) -> @location(0) vec4f {

    return vec4f(1.0, 0.0, 0.0, 1.0);
}