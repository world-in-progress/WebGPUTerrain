@group(0) @binding(0)
var<storage, read_write> validBlockCount: atomic<u32>;

@group(0) @binding(1)
var<storage, read_write> workgroupDimensions: array<u32>;  // [x, y, z] = [validBlockCount, 1, 1]

@compute @workgroup_size(1, 1, 1)
fn main() {
    let count = atomicLoad(&validBlockCount);
    workgroupDimensions[0] = count;
    workgroupDimensions[1] = 1u;
    workgroupDimensions[2] = 1u;
}

