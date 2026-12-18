export type Condition="light"|"medium"|"heavy";
export function dualMath(arv:number,sqft:number,condition:Condition,fee:number){
 const darrenRepairs={light:10000,medium:30000,heavy:60000}[condition];
 const band=sqft<1500?0:sqft<3000?1:2;
 const ginnRepairs={light:[15000,18000,25000],medium:[27000,33000,45000],heavy:[60000,65000,75000]}[condition][band];
 const tier=arv<120000?.7:arv<220000?.8:arv<300000?.815:arv<400000?.829:.849;
 const ceiling=(arv-ginnRepairs)*tier, ginnMao=ceiling-fee;
 return {darrenRepairs,darrenCap:arv*.7-darrenRepairs-fee,ginnRepairs,tier,ginnCeiling:ceiling,ginnMao,ginnOpening:ginnMao*.7};
}
