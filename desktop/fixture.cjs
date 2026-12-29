module.exports = (url) => `process.stdin.setRawMode(true);
    let n=0;
    function stream(left){
      process.stdout.write(('stream-'+n+' '+'.'.repeat(32)+'\\r\\n').repeat(100));
      if(left>1)setTimeout(()=>stream(left-1),10);
      else console.log('stream-end');
    }
    console.log('READY ${url}');
    process.stdin.on('data',key=>{
      if(key.toString()==='s')return stream(100);
      if(key.toString()==='b')process.stdout.write('0123456789abcdef'.repeat(3).concat('\\r\\n').repeat(10000));
      console.log('ack-'+(++n))
    })`;

module.exports.layouts = {
  dev: [
    { place: 'tab', shell: 'shell' },
    { place: 'right', shell: 'tools' },
    { place: 'down', shell: 'logs' },
    { place: 'tab', action: 'watch' },
  ],
};
