import type { SupabaseClient } from "@supabase/supabase-js";

export function emailEligible(lead:any):boolean{
 return ["opted_in","existing"].includes(String(lead?.email_consent_status||"unknown")) && !lead?.email_unsubscribed;
}
export function smsEligible(lead:any):boolean{
 return String(lead?.sms_consent_status||"unknown")==="opted_in" && !lead?.sms_unsubscribed && lead?.do_not_call!==true;
}
/** Fail-closed automated-call gate. Unknown DNC/timezone is not clearance. */
export async function automatedCallGate(supabase:SupabaseClient,userId:string,leadId:string|null,now=new Date()):Promise<{allowed:boolean;permanent:boolean;reason:string}>{
 if(!leadId) return {allowed:false,permanent:false,reason:"missing lead"};
 const {data:lead,error}=await supabase.from("leads").select("id,tags,recipient_timezone,do_not_call").eq("id",leadId).eq("user_id",userId).single();
 if(error||!lead) return {allowed:false,permanent:false,reason:"lead safety data unavailable"};
 const tags=(Array.isArray((lead as any).tags)?(lead as any).tags:[]).map((t:any)=>String(t).toLowerCase());
 if((lead as any).do_not_call===true||tags.some((t:string)=>["dnc","do_not_call","excluded","opted_out"].includes(t)))
  return {allowed:false,permanent:true,reason:"do-not-call/excluded"};
 if((lead as any).do_not_call!==false) return {allowed:false,permanent:false,reason:"DNC status unknown"};
 const tz=String((lead as any).recipient_timezone||"");
 if(!tz) return {allowed:false,permanent:false,reason:"recipient timezone unknown"};
 let hour:number;
 try{hour=Number(new Intl.DateTimeFormat("en-US",{timeZone:tz,hour:"numeric",hourCycle:"h23"}).format(now));}
 catch{return {allowed:false,permanent:false,reason:"invalid recipient timezone"};}
 if(hour<9||hour>=20) return {allowed:false,permanent:false,reason:"recipient quiet hours"};
 return {allowed:true,permanent:false,reason:"eligible"};
}
