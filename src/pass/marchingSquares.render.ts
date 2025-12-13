import { TimingHelper, NoTimingHelper } from '../util/timingHelper'
import MSShader from '../shaders/marchingSquares.wgsl?raw'

type MSInput = {
  terrainTexture: GPUTexture
  blockInfoBuffer: GPUBuffer
  blockFlagBuffer: GPUBuffer
  isoValue: number
}

export default class MSRenderer {

  private device: GPUDevice
  private renderTexture: GPUTexture

  private MSPipeline!: GPURenderPipeline
  private MSRenderGroup!: GPUBindGroup

  private blockFlagBuffer!: GPUBuffer

  private timingHelper!: TimingHelper
  private noTimingHelper!: NoTimingHelper


  private constructor(device: GPUDevice, renderTexture: GPUTexture) {
    this.device = device
    this.renderTexture = renderTexture
  }

  static create(device: GPUDevice, renderTexture: GPUTexture, input: MSInput) {
    const ms = new MSRenderer(device, renderTexture)

    ms.blockFlagBuffer = input.blockFlagBuffer

    ms.MSPipeline = device.createRenderPipeline({
      label: 'marching squares pipeline',
      layout: 'auto',
      vertex: {
        module: device.createShaderModule({
          code: MSShader
        }),
        entryPoint: 'vsMain'
      },
      fragment: {
        module: device.createShaderModule({
          code: MSShader
        }),
        entryPoint: 'fsMain',
        targets: [{ format: 'rgba16uint' }]
      },
      primitive: {
        topology: 'triangle-strip',
      }
    })



    const isoParamsBuffer = device.createBuffer({
      label: 'marching squares iso params buffer',
      size: 4, // isoLevel
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    })


    device.queue.writeBuffer(isoParamsBuffer, 0, new Float32Array([input.isoValue]))

    ms.MSRenderGroup = device.createBindGroup({
      layout: ms.MSPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: input.terrainTexture.createView() },
        { binding: 1, resource: { buffer: isoParamsBuffer } },
        { binding: 2, resource: { buffer: input.blockInfoBuffer } },
        { binding: 3, resource: { buffer: input.blockFlagBuffer } },
      ]
    })

    ms.timingHelper = new TimingHelper(device)
    ms.noTimingHelper = new NoTimingHelper()

    return ms
  }

  render() {

    const commandEncoder = this.device.createCommandEncoder()

    commandEncoder.clearBuffer(this.blockFlagBuffer!)

    const MSRenderPass = this.noTimingHelper.beginRenderPass(commandEncoder, {
      colorAttachments: [
        {
          view: this.renderTexture.createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0.0 },
          loadOp: 'clear',
          storeOp: 'store'
        }
      ]
    })

    MSRenderPass.setPipeline(this.MSPipeline)
    MSRenderPass.setBindGroup(0, this.MSRenderGroup)
    MSRenderPass.draw(4)
    MSRenderPass.end()

    this.device.queue.submit([commandEncoder.finish()])
  }
}