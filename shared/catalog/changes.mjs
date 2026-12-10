// Compare approved revisions only. Publish categories, not old values or editorial data.
const groups={schedule:['start_at','end_at','event_status'],registration:['registration','deadline_at'],venue:['format','location','venue_name','street_address','address_locality','address_region','address_country'],fee:['fee','fee_kind'],scholarship:['support','support_url','support_deadline_at','support_details','travel_support','lodging_support','ticket_support','vocational_eligible','scholarship_programs'],description:['name','description','category','tags','audiences','networking','organizer','url','public_access']};
export const changeLabels=Object.freeze({published:'掲載開始',schedule:'開催日程・開催状況',registration:'募集状況・応募期限',venue:'会場・開催形式',fee:'参加費',scholarship:'学生支援制度',description:'イベント紹介・分類'});
export function changeKinds(before,after){
 if(!before)return ['published'];
 return Object.entries(groups).filter(([,keys])=>keys.some(k=>JSON.stringify(before[k]??null)!==JSON.stringify(after[k]??null))).map(([k])=>k);
}
