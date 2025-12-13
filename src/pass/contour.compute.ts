import { TimingHelper, NoTimingHelper } from '../util/timingHelper'
import blockFilterShader from '../shaders/blockFilter.compute.wgsl?raw'
import prepareIndirectShader from '../shaders/prepareIndirect.compute.wgsl?raw'
import CTComputeShader from '../shaders/contourTracing.compute.wgsl?raw'
import MSRenderer from '../pass/marchingSquares.render'

type ContourInput = {
  terrainTexture: GPUTexture
}

type ContourOutput = {
  contourSegmentsBuffer: GPUBuffer
  contourMetaBuffer: GPUBuffer
}

export default class ContourComputer {

  private device: GPUDevice

  private MSRenderer!: MSRenderer

  private blockFilterPipeline!: GPUComputePipeline
  private prepareIndirectPipeline!: GPUComputePipeline
  private CTPipeline!: GPUComputePipeline

  private blockFlagBuffer!: GPUBuffer
  private blockIndexBuffer!: GPUBuffer
  private validBlockCountBuffer!: GPUBuffer
  private workgroupDimensionsBuffer!: GPUBuffer
  private contourSegmentsBuffer!: GPUBuffer
  private contourMetaBuffer!: GPUBuffer
  private visitedBuffer!: GPUBuffer

  private blockFilterComputeGroup!: GPUBindGroup
  private prepareIndirectComputeGroup!: GPUBindGroup
  private CTComputeGroup!: GPUBindGroup

  private blockSize: number = 32
  private blockNumPerRow!: number
  private blockNumPerCol!: number
  private blockNum!: number
  private isoValue = -3

  private MSResultTexture!: GPUTexture

  private timingHelper!: TimingHelper
  private noTimingHelper!: NoTimingHelper


  private constructor(device: GPUDevice) {
    this.device = device
  }

  static create(device: GPUDevice, input: ContourInput) {
    const c = new ContourComputer(device)

    c.blockFilterPipeline = device.createComputePipeline({
      label: 'block filter pipeline',
      layout: 'auto',
      compute: {
        module: device.createShaderModule({
          code: blockFilterShader,
        }),
        entryPoint: "main"
      }
    });

    // Convert block count to workgroup dimensions
    c.prepareIndirectPipeline = device.createComputePipeline({
      label: 'prepare indirect pipeline',
      layout: 'auto',
      compute: {
        module: device.createShaderModule({
          code: prepareIndirectShader,
        }),
        entryPoint: "main"
      }
    });

    c.CTPipeline = device.createComputePipeline({
      label: 'contour tracing pipeline',
      layout: 'auto',
      compute: {
        module: device.createShaderModule({
          code: CTComputeShader,
        }),
        entryPoint: "main"
      }
    })

    c.blockNumPerRow = Math.ceil(input.terrainTexture.width / c.blockSize)
    c.blockNumPerCol = Math.ceil(input.terrainTexture.height / c.blockSize)
    c.blockNum = c.blockNumPerRow * c.blockNumPerCol;

    // Block filter buffer
    c.blockFlagBuffer = device.createBuffer({
      label: 'valid block index buffer',
      size: c.blockNum * 4,  // 标记每个 block 是否非空
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    c.blockIndexBuffer = device.createBuffer({
      label: 'block index buffer',
      size: c.blockNum * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });

    c.validBlockCountBuffer = device.createBuffer({
      label: 'block count buffer',
      size: 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });

    const blockInfoBuffer = device.createBuffer({
      label: 'marching squares block info buffer',
      size: 8, // blockSize(u32) + blocksPerRow(u32)
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    })

    device.queue.writeBuffer(blockInfoBuffer, 0, new Uint32Array([c.blockSize, c.blockNumPerRow]))

    // Contour buffer    
    c.contourSegmentsBuffer = device.createBuffer({
      label: 'contour segments vertices buffer',
      size: c.blockNum * 500 * 8,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST
    });

    c.contourMetaBuffer = device.createBuffer({
      label: 'contour meta buffer',
      size: c.blockNum * 50 * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST
    });

    c.visitedBuffer = device.createBuffer({
      label: 'visited buffer',
      size: c.blockNum * c.blockSize * c.blockSize * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
    });

    c.workgroupDimensionsBuffer = device.createBuffer({
      label: 'workgroup dimensions buffer',
      size: 12,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_SRC,
    });


    c.blockFilterComputeGroup = device.createBindGroup({
      layout: c.blockFilterPipeline.getBindGroupLayout(0),
      entries: [
        {
          binding: 0,
          resource: {
            buffer: c.blockFlagBuffer!,
          }
        },
        {
          binding: 1,
          resource: {
            buffer: c.blockIndexBuffer!,
          }
        },
        {
          binding: 2,
          resource: {
            buffer: c.validBlockCountBuffer,
          }
        },
        {
          binding: 3,
          resource: {
            buffer: blockInfoBuffer,
          }
        }
      ]
    });

    c.prepareIndirectComputeGroup = device.createBindGroup({
      layout: c.prepareIndirectPipeline.getBindGroupLayout(0),
      entries: [
        {
          binding: 0,
          resource: {
            buffer: c.validBlockCountBuffer,
          }
        },
        {
          binding: 1,
          resource: {
            buffer: c.workgroupDimensionsBuffer,
          }
        }
      ]
    });


    c.MSResultTexture = device.createTexture({
      label: 'marching squares result texture',
      size: [input.terrainTexture.width, input.terrainTexture.height],
      format: "rgba16uint",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    })

    c.CTComputeGroup = device.createBindGroup({
      layout: c.CTPipeline.getBindGroupLayout(0),
      entries: [
        {
          binding: 0,
          resource: c.MSResultTexture.createView(),
        },
        {
          binding: 1,
          resource: {
            buffer: c.contourSegmentsBuffer,
          }
        },
        {
          binding: 2,
          resource: {
            buffer: c.contourMetaBuffer,
          }
        },
        {
          binding: 3,
          resource: {
            buffer: c.visitedBuffer,
          }
        },
        {
          binding: 4,
          resource: {
            buffer: c.blockIndexBuffer,
          }
        }
      ]
    })

    c.MSRenderer = MSRenderer.create(device,
      c.MSResultTexture,
      { terrainTexture: input.terrainTexture, blockInfoBuffer, blockFlagBuffer: c.blockFlagBuffer, isoValue: c.isoValue }
    )

    c.timingHelper = new TimingHelper(device)
    c.noTimingHelper = new NoTimingHelper()

    return c
  }

  compute(): ContourOutput {
    ////
    // Render pass —— Marching sqaures pass(1500us)
    ////
    this.MSRenderer.render()

    const commandEncoder = this.device.createCommandEncoder()
    this.device.queue.writeBuffer(this.validBlockCountBuffer, 0, new Uint32Array([0]))
    commandEncoder.clearBuffer(this.blockIndexBuffer)
    commandEncoder.clearBuffer(this.contourSegmentsBuffer)
    commandEncoder.clearBuffer(this.contourMetaBuffer)

    ////
    // Compute pass 1 —— Block filter: 提取包含等高线的 block(70us)
    ////
    const blockFilterPass = this.noTimingHelper.beginComputePass(commandEncoder)
    blockFilterPass.setPipeline(this.blockFilterPipeline)
    blockFilterPass.setBindGroup(0, this.blockFilterComputeGroup)
    blockFilterPass.dispatchWorkgroups(this.blockNumPerRow, this.blockNumPerCol, 1)
    blockFilterPass.end()

    ////
    // Compute pass 2 —— Prepare indirect: 将 validBlockCount 复制到 workgroupDimensions(8us)
    ////
    const prepareIndirectPass = this.noTimingHelper.beginComputePass(commandEncoder)
    prepareIndirectPass.setPipeline(this.prepareIndirectPipeline)
    prepareIndirectPass.setBindGroup(0, this.prepareIndirectComputeGroup)
    prepareIndirectPass.dispatchWorkgroups(1, 1, 1)
    prepareIndirectPass.end()

    ////
    // Compute pass 3 —— Block-wise contour tracing pass(7000us 压缩到 1200us)
    ////
    const CTComputePass = this.timingHelper.beginComputePass(commandEncoder)
    CTComputePass.setPipeline(this.CTPipeline)
    CTComputePass.setBindGroup(0, this.CTComputeGroup)
    CTComputePass.dispatchWorkgroupsIndirect(this.workgroupDimensionsBuffer, 0)
    CTComputePass.end()

    this.device.queue.submit([commandEncoder.finish()])

    this.timingHelper.getResult().then(gpuTime => {
      console.log(`GPU time: ${gpuTime / 1000}us`)
    })

    return { contourSegmentsBuffer: this.contourSegmentsBuffer, contourMetaBuffer: this.contourMetaBuffer }
  }

  async getContourData() {
    const contourSegmentsStagingBuffer = this.device.createBuffer({
      size: this.blockNum * 500 * 8,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });

    const contourMetaStagingBuffer = this.device.createBuffer({
      size: this.blockNum * 50 * 4,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });

    const commandEncoder = this.device.createCommandEncoder()

    commandEncoder.copyBufferToBuffer(
      this.contourSegmentsBuffer,
      0,
      contourSegmentsStagingBuffer,
      0,
      this.blockNum * 500 * 8
    )

    commandEncoder.copyBufferToBuffer(
      this.contourMetaBuffer,
      0,
      contourMetaStagingBuffer,
      0,
      this.blockNum * 50 * 4
    )

    this.device.queue.submit([commandEncoder.finish()])

    await contourSegmentsStagingBuffer!.mapAsync(
      GPUMapMode.READ,
      0, // Offset
      this.blockNum * 500 * 8 // Length
    );
    const copyArrayBuffer = contourSegmentsStagingBuffer.getMappedRange(0, this.blockNum * 500 * 8);
    const contourSegments = copyArrayBuffer.slice();
    contourSegmentsStagingBuffer!.unmap();

    await contourMetaStagingBuffer.mapAsync(
      GPUMapMode.READ,
      0, // Offset
      this.blockNum * 50 * 4 // Length
    );
    const copyArrayBuffer2 = contourMetaStagingBuffer.getMappedRange(0, this.blockNum * 50 * 4);
    const contourMeta = copyArrayBuffer2.slice();
    contourMetaStagingBuffer!.unmap();

    return { contourSegments, contourMeta }
  }

  getContourBuffer() {
    return { contourSegmentsBuffer: this.contourSegmentsBuffer, contourMetaBuffer: this.contourMetaBuffer }
  }

  getMSResultTexture() {
    return this.MSResultTexture
  }

  getBlockInfo() {
    return {
      blockNum: this.blockNum,
      blockSize: this.blockSize,
      blockNumPerCol: this.blockNumPerCol,
      blockNumPerRow: this.blockNumPerRow
    }
  }
}