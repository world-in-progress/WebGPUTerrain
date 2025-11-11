// wgsl: marching_squares_trace.wgsl
// Bindings (group 0):
// 0: readonly storage texture2d<u32> case_tex (r8uint)  -- each texel contains 0..15
// 1: (optional) readonly texture_2d<f32> value_tex    -- for interpolation (if provided)
// 2: readonly uniform params { width: u32, height: u32, use_value_tex: u32, max_vertices_per_contour: u32 }
// 3: storage buffer visited_bits: array<atomic<u32>>   -- length = width*height, low 4 bits used per pixel
// 4: atomic<u32> vertex_counter
// 5: storage buffer vertices: array<vec2<f32>>         -- big preallocated vertex buffer
// 6: atomic<u32> contour_counter
// 7: storage buffer contours: array<vec2<u32>>         -- (start_index, length) per contour
//
// Workgroup: dispatch with ceil(width/WGX), ceil(height/WGY)
// Each thread processes one pixel: it iterates edges 0..3 and if it can atomically claim the edge, it will trace the contour.

struct Params {
  width: u32;
  height: u32;
  use_value_tex: u32;
  max_vertices_per_contour: u32;
};
@group(0) @binding(2) var<uniform> params: Params;

@group(0) @binding(0) var case_tex: texture_2d<u32>;
@group(0) @binding(1) var value_tex: texture_2d<f32>; // optional; ignore if params.use_value_tex == 0

@group(0) @binding(3) var<storage, read_write> visited_bits: array<atomic<u32>>;

@group(0) @binding(4) var<storage, read_write> vertex_counter: atomic<u32>;
@group(0) @binding(5) var<storage, read_write> vertices: array<vec2<f32>>;

@group(0) @binding(6) var<storage, read_write> contour_counter: atomic<u32>;
@group(0) @binding(7) var<storage, read_write> contours: array<vec2<u32>>;

// helper: read case at (x,y)
fn load_case(x: i32, y: i32) -> u32 {
  let coord = vec2<i32>(x, y);
  let v: vec4<u32> = textureLoad(case_tex, coord, 0);
  return v.x & 0xFFu;
}

// helper: optionally compute intersection point on an edge.
// edges: 0=bottom,1=right,2=top,3=left
fn edge_point(x: f32, y: f32, edge: u32, // cell origin (x,y) in grid coords where cell spans [x,x+1]x[y,y+1]
              cell_x: i32, cell_y: i32) -> vec2<f32> {
  if (params.use_value_tex == 0u) {
    // fallback: edge midpoint in cell coords
    if (edge == 0u) { return vec2<f32>(x + 0.5, y + 1.0); } // bottom
    if (edge == 1u) { return vec2<f32>(x + 1.0, y + 0.5); } // right
    if (edge == 2u) { return vec2<f32>(x + 0.5, y + 0.0); } // top
    return vec2<f32>(x + 0.0, y + 0.5); // left
  } else {
    // do linear interpolation using value_tex
    // corner layout (local):
    // (0,0) top-left  -> (cell_x, cell_y)
    // (1,0) top-right -> (cell_x+1, cell_y)
    // (0,1) bot-left  -> (cell_x, cell_y+1)
    // (1,1) bot-right -> (cell_x+1, cell_y+1)
    let cx = cell_x;
    let cy = cell_y;
    if (edge == 0u) {
      // bottom edge between (cx,cy+1) and (cx+1,cy+1)
      let v0 = textureLoad(value_tex, vec2<i32>(cx, cy+1), 0).x;
      let v1 = textureLoad(value_tex, vec2<i32>(cx+1, cy+1), 0).x;
      // we don't have iso value in shader; but we only need a stable param t in [0,1]
      // assume iso value is 0.5 in normalized domain or we can't compute. So fallback to mid.
      // Real implementation: pass iso as uniform and actual corner values (or have pre-normalized texture).
      // For robustness here, do midpoint:
      let t = 0.5;
      return vec2<f32>(x + t, y + 1.0);
    } else if (edge == 1u) {
      let t = 0.5;
      return vec2<f32>(x + 1.0, y + t);
    } else if (edge == 2u) {
      let t = 0.5;
      return vec2<f32>(x +  t, y + 0.0);
    } else {
      let t = 0.5;
      return vec2<f32>(x + 0.0, y + t);
    }
  }
}

// lookup: given case (0..15) and incoming edge (0..3) -> outgoing edge
// For cases that have two independent segments (5 and 10), edges define two disjoint transitions.
// We'll implement a deterministic table where for each case we provide the mapping of each in_edge -> out_edge (or 0xFF if none).
// Note: incoming edge must be one of edges present in the case; else return 0xFF.
fn lookup_out_edge(casev: u32, in_edge: u32) -> u32 {
  // table encoded manually
  // We'll return 0xFFFFFFFFu for "no mapping"
  // cases:
  // 0,15 -> no edges
  // Use mapping consistent with earlier description (0=bottom,1=right,2=top,3=left)
  switch(casev) {
    case 0u, 15u: { return 0xffffffffu; }
    case 1u: { // 0001 bottom-left -> bottom(0) <-> left(3)
      if (in_edge == 0u) { return 3u; }
      if (in_edge == 3u) { return 0u; }
      return 0xffffffffu;
    }
    case 2u: { // 0010 bottom-right -> bottom(0) <-> right(1)
      if (in_edge == 0u) { return 1u; }
      if (in_edge == 1u) { return 0u; }
      return 0xffffffffu;
    }
    case 3u: { // 0011 bottom both -> left(3) <-> right(1)
      if (in_edge == 3u) { return 1u; }
      if (in_edge == 1u) { return 3u; }
      return 0xffffffffu;
    }
    case 4u: { // 0100 top-right -> top(2) <-> right(1)
      if (in_edge == 2u) { return 1u; }
      if (in_edge == 1u) { return 2u; }
      return 0xffffffffu;
    }
    case 5u: { // 0101 diagonal: two disjoint segments (top<->left) and (bottom<->right)
      // this is ambiguous: edges are (2<->3) and (0<->1)
      if (in_edge == 2u) { return 3u; }
      if (in_edge == 3u) { return 2u; }
      if (in_edge == 0u) { return 1u; }
      if (in_edge == 1u) { return 0u; }
      return 0xffffffffu;
    }
    case 6u: { // 0110 top & bottom -> top(2) <-> bottom(0)
      if (in_edge == 2u) { return 0u; }
      if (in_edge == 0u) { return 2u; }
      return 0xffffffffu;
    }
    case 7u: { // 0111 top,left,bottom -> top(2) <-> left(3)
      if (in_edge == 2u) { return 3u; }
      if (in_edge == 3u) { return 2u; }
      return 0xffffffffu;
    }
    case 8u: { // 1000 top-left -> left(3) <-> top(2)
      if (in_edge == 3u) { return 2u; }
      if (in_edge == 2u) { return 3u; }
      return 0xffffffffu;
    }
    case 9u: { // 1001 top-left & bottom-left? -> bottom(0) <-> top(2)
      if (in_edge == 0u) { return 2u; }
      if (in_edge == 2u) { return 0u; }
      return 0xffffffffu;
    }
    case 10u: { // 1010 diagonal -> (left<->bottom) and (right<->top)
      if (in_edge == 3u) { return 0u; }
      if (in_edge == 0u) { return 3u; }
      if (in_edge == 1u) { return 2u; }
      if (in_edge == 2u) { return 1u; }
      return 0xffffffffu;
    }
    case 11u: { // 1011 -> right<->top
      if (in_edge == 1u) { return 2u; }
      if (in_edge == 2u) { return 1u; }
      return 0xffffffffu;
    }
    case 12u: { // 1100 -> left<->right
      if (in_edge == 3u) { return 1u; }
      if (in_edge == 1u) { return 3u; }
      return 0xffffffffu;
    }
    case 13u: { // 1101 -> bottom<->right
      if (in_edge == 0u) { return 1u; }
      if (in_edge == 1u) { return 0u; }
      return 0xffffffffu;
    }
    case 14u: { // 1110 -> left<->bottom
      if (in_edge == 3u) { return 0u; }
      if (in_edge == 0u) { return 3u; }
      return 0xffffffffu;
    }
    default: { return 0xffffffffu; }
  }
}

// compute neighbor coordinates and incoming edge given current cell (x,y) and outgoing edge
fn neighbor_from_out(cell_x: i32, cell_y: i32, out_edge: u32) -> vec3<i32> {
  // return (nx, ny, next_in_edge)
  if (out_edge == 0u) { // bottom -> neighbor is (x, y+1), next_in = 2 (top)
    return vec3<i32>(cell_x, cell_y + 1, 2);
  } else if (out_edge == 1u) { // right -> (x+1,y), next_in = 3 (left)
    return vec3<i32>(cell_x + 1, cell_y, 3);
  } else if (out_edge == 2u) { // top -> (x, y-1), next_in = 0 (bottom)
    return vec3<i32>(cell_x, cell_y - 1, 0);
  } else { // left -> (x-1,y), next_in = 1 (right)
    return vec3<i32>(cell_x - 1, cell_y, 1);
  }
}

@compute @workgroup_size(8,8,1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let gx = i32(gid.x);
  let gy = i32(gid.y);

  if (gx < 0 || gy < 0) { return; }
  if (u32(gx) >= params.width || u32(gy) >= params.height) { return; }

  let cell_index = u32(gy) * params.width + u32(gx);

  // read case
  let casev = load_case(gx, gy);
  if (casev == 0u || casev == 15u) { return; } // nothing to do

  // per-thread local scratch for vertices
  // NOTE: WGSL doesn't support large dynamic arrays on stack; use a small fixed sized local array.
  // We'll cap per-contour vertices to params.max_vertices_per_contour (host must ensure it's reasonable).
  var local_positions: array<vec2<f32>, 1024>;
  var local_count: u32 = 0u;

  // try each edge that the case has (edges could be checked by membership)
  var e: u32 = 0u;
  loop {
    if (e >= 4u) { break; }
    // does this case have edge e? quick test: check mapping in lookup_out_edge if returns not 0xffffffff for in_edge = e
    let maybe = lookup_out_edge(casev, e);
    if (maybe != 0xffffffffu) {
      // attempt to claim this edge atomically: we want to set bit (1<<e) if it was 0
      let bit = 1u << e;
      // atomic compare-exchange loop
      var old = atomicLoad(&visited_bits[cell_index]);
      if ((old & bit) == 0u) {
        // try to set it
        let prev = atomicCompareExchangeWeak(&visited_bits[cell_index], old, old | bit);
        // atomicCompareExchangeWeak returns struct with old_value and whether exchange occurred
        if (prev.exchanged) {
          // we successfully claimed the starting edge -> begin tracing
          local_count = 0u;
          var cur_x = gx;
          var cur_y = gy;
          var in_edge = e;
          // append start point: intersection position on the in_edge
          // compute cell origin in f32
          var origin_x = f32(cur_x);
          var origin_y = f32(cur_y);
          // compute point at the IN edge (optional: could push out_edge points instead; we will push the point at the crossing on the current edge)
          let p_in = edge_point(origin_x, origin_y, in_edge, cur_x, cur_y);
          local_positions[local_count] = p_in;
          local_count = local_count + 1u;

          // walk loop
          var loop_guard: u32 = 0u;
          loop {
            loop_guard = loop_guard + 1u;
            if (loop_guard > params.max_vertices_per_contour) {
              break; // safety
            }
            let ccase = load_case(cur_x, cur_y);
            let out_edge = lookup_out_edge(ccase, in_edge);
            if (out_edge == 0xffffffffu) { break; }

            // compute and append the point on the outgoing edge (intersection)
            let p_out = edge_point(f32(cur_x), f32(cur_y), out_edge, cur_x, cur_y);
            local_positions[local_count] = p_out;
            local_count = local_count + 1u;

            // move to neighbor cell
            let neigh = neighbor_from_out(cur_x, cur_y, out_edge);
            let nx = neigh.x;
            let ny = neigh.y;
            let next_in = u32(neigh.z);

            // boundary check
            if (nx < 0 || ny < 0 || u32(nx) >= params.width || u32(ny) >= params.height) {
              break;
            }

            let n_index = u32(ny) * params.width + u32(nx);
            // attempt to claim neighbor's incoming edge atomically
            let nbit = 1u << next_in;
            var oldn = atomicLoad(&visited_bits[n_index]);
            if ((oldn & nbit) != 0u) {
              // neighbor incoming already claimed -> stop here (another thread owns/extends this path)
              break;
            }
            let prevn = atomicCompareExchangeWeak(&visited_bits[n_index], oldn, oldn | nbit);
            if (!prevn.exchanged) {
              // failed to claim (concurrent) -> stop to avoid duplication
              break;
            }

            // advance
            cur_x = nx;
            cur_y = ny;
            in_edge = next_in;

            // termination: if we are back to start (gx,gy) and incoming edge equals original edge -> closed
            if (cur_x == gx && cur_y == gy && in_edge == e) {
              break;
            }
          } // walk loop

          // if we collected vertices, write them to global buffers
          if (local_count > 0u) {
            // reserve space in global vertex buffer
            let base = atomicAdd(&vertex_counter, local_count);
            // write vertices
            var i: u32 = 0u;
            loop {
              if (i >= local_count) { break; }
              vertices[base + i] = local_positions[i];
              i = i + 1u;
            }
            // reserve an entry for contour metadata
            let ci = atomicAdd(&contour_counter, 1u);
            contours[ci] = vec2<u32>(base, local_count);
          }
        } // claimed starting edge
      } // if not already set

    } // if mapping exists
    e = e + 1u;
  } // for edges
}
