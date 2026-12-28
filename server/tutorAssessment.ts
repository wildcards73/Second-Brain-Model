// Deliberately narrow. Only a direct lookup in an explicit, unmodified
// integer list is graded here. Other replies stay with the tutor.
export function checkListAnswer(previous:string,reply:string){
  const raw=reply.trim();
  if(!/^-?\d{1,12}$/.test(raw))return;
  const text=previous.replace(/[*\x60]/g,'').trim();
  const words=['zero','one','two','three','four','five','six','seven','eight','nine'];
  const questions=[...text.matchAll(/\b(?:what|which|identify|find|give me)\s+(?:the\s+)?(?:test\s+)?(?:score(?:\s+value)?|value|number|item|element)\s+(?:(?:that\s+)?(?:is|sits|appears|lies|is stored)\s+)?at index\s+(zero|one|two|three|four|five|six|seven|eight|nine|\d{1,3})\b/gi)];
  if(questions.length!==1)return;
  const question=questions[0];
  const tail=text.slice(question.index!+question[0].length);
  if(!/^(?: in (?:this|the|our) (?:list|array))?\s*[?.!]?(?:\s+please (?:reply|tell me|type|answer)[^?!.]*[.!]?)?$/i.test(tail))return;
  const before=text.slice(0,question.index);
  const lists=[...before.matchAll(/\[\s*(-?\d{1,12}(?:\s*,\s*-?\d{1,12}){1,39})\s*\]/g)];
  if(!lists.length){
    // Spoken lists in older lessons, e.g. "scores of 5 10 15 and 20".
    lists.push(...before.matchAll(/\b(?:scores|numbers|values) of (\d{1,12}(?:[ ,]+\d{1,12}){1,38},? and \d{1,12})(?=\s|[.!?](?:\s|$)|$)/gi));
  }
  if(lists.length!==1)return;
  const list=lists[0];
  const between=before.slice(list.index!+list[0].length);
  if(between.length>400||/\b(?:sort\w*|revers\w*|insert\w*|remov\w*|append\w*|pop\w*|delet\w*|add\w*|chang\w*|updat\w*|replace\w*|one-based|1-based|slice\w*|after|if)\b|[\[\]=?]/i.test(between))return;
  if(/\b(?:one-based|1-based|sort\w*|revers\w*|instead of python)\b/i.test(before.slice(0,list.index).slice(-100)))return;
  const values=list[1].match(/-?\d+/g)!.map(Number);
  const key=question[1].toLowerCase();
  const index=/^\d+$/.test(key)?Number(key):words.indexOf(key);
  if(index<0||index>=values.length)return;
  const given=Number(raw),expected=values[index];
  const position=values.indexOf(given);
  const at=position<0?'That number is outside this list.':given+' appears at index '+position+'.';
  const retry='Use the same list ['+values.join(', ')+']. What value is at index '+index+'?';
  return {correct:given===expected,expected,index,
    correction:'Not quite. '+at+' Python counts positions from zero, so the first item is at index 0. '+(index===0?'Look at the first item.':'Count from the left, starting with 0.')+'\n\n'+retry};
}
