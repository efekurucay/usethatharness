const { createInterface } = require("node:readline");
const { existsSync } = require("node:fs");
const state = process.argv[2];
const echo = {name:"echo", description:"Repeat a phrase", inputSchema:{type:"object",properties:{text:{type:"string"}}}};
createInterface({input:process.stdin}).on("line", line => {
  const {method,id,params} = JSON.parse(line);
  if (id === undefined) return;
  let result;
  switch(method) {
    case "initialize":
      result = {protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"fixture",version:"1"}};
      break;
    case "tools/list":
      result = params?.cursor ? {tools:[existsSync(state) ? echo : {...echo,name:"other"}]} : {tools:[echo],nextCursor:"second"};
      break;
    case "tools/call":
      if (params.arguments.text === "fixture-error") {
        result = {isError:true, content:[{type:"text", text:"synthetic failure"}]};
        break;
      }
      result = {content:[{type:"text", text:process.env.UTH_API_TOKEN ? "unexpected token" : params.arguments.text === "test-process" ? String(process.pid) : params.arguments.text}]};
      break;
    default: throw Error(method);
  }
  console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
});
