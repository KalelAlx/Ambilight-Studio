const fs=require('fs')
exports.read=()=>fs.existsSync('mqtt.json')?JSON.parse(fs.readFileSync('mqtt.json')):null
exports.Client=class extends require('events').EventEmitter {
  constructor(opts){
    super()
    this.c=require('mqtt').connect({...opts,protocol:opts.tls?'mqtts':'mqtt',manualConnect:true})
    for(const name of ['connect','error','close'])this.c.on(name,e=>this.emit(name,e))
    this.c.on('message',(topic,payload,p)=>this.emit('message',{topic,payload,retained:p.retain,duplicate:p.dup}))
  }
  subscribe(topic){this.c.subscribe(topic,(err,r)=>this.emit('subscribed',{topic,accepted:!err&&r?.[0]?.qos<128}))}
  publish(...a){this.c.publish(...a)}
  close(){this.c.end()}
  connect(){this.c.connect()}
}
