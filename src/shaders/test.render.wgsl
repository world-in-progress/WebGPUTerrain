@group(0) @binding(1)
var<storage, read_write> vertices: array<array<vec2f, 500>>;

@vertex
fn vsMain(
    @builtin(vertex_index) vid : u32,
) -> VSOut {

    let attributes : vec4f = vertices[vertexIndex];

    var out: VSOut;
    out.position = vec4f(attributes.xy, 0.0, 1.0);
    out.uv = attributes.zw;

    return out;
}

@fragment
fn fsMain(
    in : VSOut,
) -> @location(0) vec4f {

    let value = textureSample(terrainTexture, Sampler, in.uv);
    let e = value.r;


    var outColor: vec4f;

    let depthRate = (e - elevationRange.x) / (elevationRange.y - elevationRange.x);
    // let h = (value.r + 10.0) / 15.0;
    // return vec4f(0.3 * h, h, 1 - h, 0.5);
    let color = colorMapping(e);
    // return vec4f(color, 1.0 - pow(2.71828, -20.0 * (1.0 - depthRate)));
    let alpha = clamp(-value.r, 0.0, 1.0);
    outColor = vec4f(color * alpha, alpha);

    let red = vec4f(1.0, 0.0, 0.0, 1.0);
    let grey = vec4f(0.5, 0.5, 0.5, 1.0);

    if (value.g > 0.0) {
        return select(red, grey, value.g > 0.6);
    }
    
    return outColor;
}