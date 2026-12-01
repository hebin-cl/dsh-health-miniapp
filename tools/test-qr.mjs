import qrcode from '../../dsh-health-plugin/lib/qr.js'

const payload = 'dshpair://v1?u=https%3A%2F%2Fdsh.example.com&t=' + 'x'.repeat(43)
const qr = qrcode(0, 'M')
qr.addData(payload)
qr.make()
const svg = qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true })
console.log('modules=' + qr.getModuleCount())
console.log('svg_len=' + svg.length)
console.log('isDark(0,0)=' + qr.isDark(0, 0))
console.log(svg.slice(0, 160))
if (!svg.startsWith('<svg')) { console.log('SVG_FORMAT_UNEXPECTED'); process.exit(1) }
console.log('OK')
