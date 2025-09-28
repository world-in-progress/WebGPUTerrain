import mapboxgl from 'mapbox-gl'
import TileManager from './core/tile_manager'
import { TileDrivenLayer } from './test/tileDrivenLayer'
// DOM Configuration //////////////////////////////////////////////////////////////////////////////////////////////////////

// Map
const mapDiv = document.createElement('div')
mapDiv.style.height = '100%'
mapDiv.style.width = '100%'
mapDiv.style.zIndex = '1'
mapDiv.id = 'map'
document.body.appendChild(mapDiv)

// Debug
const container = document.createElement('div')
container.style.position = 'fixed'
container.style.top = '20px'
container.style.left = '20px'
document.body.appendChild(container)

mapboxgl.accessToken = 'pk.eyJ1IjoieWNzb2t1IiwiYSI6ImNrenozdWdodDAza3EzY3BtdHh4cm5pangifQ.ZigfygDi2bK4HXY1pWh-wg'

const map = new mapboxgl.Map({
    style: 'mapbox://styles/mapbox/satellite-streets-v12',
    center: [120.2803920596891106, 34.3030449664098393],
    projection: 'mercator',
    container: 'map',
    antialias: true,
    zoom: 12,
})

map.on('load', () => {
    const tileManager = new TileManager(map) // 'tile_manager'
    map.addLayer(tileManager)

    addContrastDom(tileManager)
})

// map.on('moveend', () => {
//     const {
//         _center: { lng, lat },
//         zoom,
//         pitch,
//         bearing,
//     } = map.transform

//     window.location.hash = `#/${lng}/${lat}/${zoom}/${pitch}/${bearing}`
// })

// if (window.location.hash) {
//     const [_, lng, lat, zoom, pitch, bearing] = window.location.hash.split('/')
//     map.jumpTo({
//         center: [+lng, +lat],
//         zoom: +zoom,
//         pitch: +pitch,
//         bearing: +bearing,
//     })
// }

function addContrastDom(tileManager: TileManager) {
    const domfrag = document.createDocumentFragment()

    const button1 = document.createElement('button')
    button1.innerText = 'mapbox-raster-layer'
    button1.onclick = () => {
        map.addLayer({
            id: 'mapbox-raster-layer',
            type: 'raster',
            source: {
                id: 'mapbox-raster-source',
                type: 'raster',
                tiles: ['/TTB/v0/terrain-rgb/{z}/{x}/{y}.png'],
            },
        })
    }
    domfrag.appendChild(button1)

    const button2 = document.createElement('button')
    button2.innerText = 'underaxe-raster-layer'
    button2.onclick = () => {
        const tileDrivenLayer = new TileDrivenLayer('dLayer', tileManager)
        map.addLayer(tileDrivenLayer)
    }
    domfrag.appendChild(button2)

    const button3 = document.createElement('button')
    button3.innerText = 'remove-all'
    button3.onclick = () => {
        if (map.getLayer('dLayer')) {
            map.removeLayer('dLayer')
        }

        if (map.getLayer('mapbox-raster-layer')) {
            const layer = map.getLayer('mapbox-raster-layer')!
            const source = layer.source
            map.removeLayer('mapbox-raster-layer')
            source && map.removeSource(source)
        }
    }
    domfrag.appendChild(button3)

    container.appendChild(domfrag)
}
