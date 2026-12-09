import type {Level} from './engine';
import type {Options} from './timing';
import type {Metadata} from './metadata';
export type Mode = 'default' | 'all' | number;
export type Request =
  | {kind:'inspect'; file:File}
  | {kind:'convert'; file:File; mode:Mode; options:Options}
  | {kind:'zip'; files:Output[]};
export interface Output {name:string; bytes:Uint8Array<ArrayBuffer>}
export type Reply =
  | {kind:'meta'; meta:Metadata}
  | {kind:'log'; level:Level; text:string}
  | {kind:'progress'; fraction:number; seconds:number; track:number}
  | {kind:'state'; state:string}
  | {kind:'output'; output:Output; warnings:boolean; likelySilent?:boolean}
  | {kind:'end'; failures:number}
  | {kind:'error'; text:string};
