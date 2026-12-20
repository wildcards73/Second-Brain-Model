export type OrganizerChange = {noteId:string;reason:string;priority?:number} & (
  {type:'move';folder:string} | {type:'domain';domainId:string} |
  {type:'tag';tag:string} | {type:'link';targetNoteId:string}
);
export type OrganizerProposal = OrganizerChange & {index:number;title:string;targetTitle?:string;blocked?:string};
export interface OrganizerNoteState {relativePath:string;domainId:string;tags:string[];links:string[];contentHash:string}
export interface OrganizerFilePreview {noteId:string;title:string;before:OrganizerNoteState;after:OrganizerNoteState}
export interface OrganizerPreview {token:string;selected:number[];files:OrganizerFilePreview[];newFolders:string[]}
export interface OrganizerBatch {
  status:'applying'|'applied'|'undoing'|'undone'|'rolled_back'|'recovery_required'|'rejected';
  selected:number[];rejected:number[];files:OrganizerFilePreview[];newFolders:string[];
  createdAt:string;updatedAt:string;
}
export interface OrganizerChangesResponse {
  proposals:OrganizerProposal[];
  unavailable?:string;
  batch?:OrganizerBatch;
}
