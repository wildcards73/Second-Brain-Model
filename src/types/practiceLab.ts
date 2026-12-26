// Numeric expressions only. Never forward learner input to a shell, a model or a JS runtime.
export function practiceLab(source:string):string {
  if (source.length>2000 || source.split('\n').length>40) throw Error('Use up to 40 lines and 2,000 characters.');
  const vars=new Map<string,number>(),output:string[]=[];
  for(const [index,line] of source.split('\n').entries()){
    const text=line.split('#')[0].trim();
    if(!text)continue;
    function fail(message:string):never {throw Error('Line '+(index+1)+' · '+message);}
    const assign=text.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
    const show=text.match(/^print\((.+)\)$/);
    if(!assign&&!show)fail('Use name = expression or print(expression).');
    const tokens=(assign?.[2]??show![1]).match(/\d+(?:\.\d+)?|[A-Za-z_]\w*|\S/g)??[];
    if(tokens.length>100)fail('Split this expression into smaller steps.');
    let pos=0;
    function atom():number {
      const token=tokens[pos++];
      if(token==='-')return -atom();
      if(token==='('){
        const n=sum();
        if(tokens[pos++]!==')')fail('Expected a closing parenthesis.');
        return n;
      }
      if(!token)fail('Expected a number or variable.');
      if(/^\d/.test(token))return Number(token);
      if(!vars.has(token))fail('Unknown variable or symbol '+token);
      return vars.get(token)!;
    }
    function product(){
      let n=atom();
      while(tokens[pos]==='*'||tokens[pos]==='/'){
        const op=tokens[pos++],next=atom();
        if(op==='/'&&next===0)fail('Cannot divide by zero.');
        n=op==='*'?n*next:n/next;
      }
      return n;
    }
    function sum(){
      let n=product();
      while(tokens[pos]==='+'||tokens[pos]==='-'){
        const op=tokens[pos++],next=product();
        n=op==='+'?n+next:n-next;
      }
      return n;
    }
    const result=sum();
    if(pos!==tokens.length||!Number.isFinite(result))fail('Check the expression and number sizes.');
    if(assign)vars.set(assign[1],result);
    else output.push(String(result));
  }
  return output.join('\n')||'Use print(variable) to see a result.';
}
