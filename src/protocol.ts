import type {Level} from './engine';
import type {Options} from './timing';
import type {Metadata} from './metadata';
import type {ImportedSong} from './zip-input';
export type Mode = 'default' | 'all' | number;
export type Request =
  | {kind:'unzip'; file:File; queuedBytes:number}
  | {kind:'inspect'; file:File}
  | {kind:'convert'; file:File; mode:Mode; options:Options}
  | {kind:'zip'; files:Output[]};
export interface Output {name:string; bytes:Uint8Array<ArrayBuffer>}
export type Reply =
  | {kind:'songs'; files:ImportedSong[]}
  | {kind:'zip'; bytes:Uint8Array<ArrayBuffer>}
  | {kind:'meta'; meta:Metadata}
  | {kind:'log'; level:Level; text:string; verbose?:boolean}
  | {kind:'progress'; fraction:number; seconds:number; track:number; phase?:string}
  | {kind:'state'; state:string}
  | {kind:'output'; output:Output; warnings:string[]; likelySilent:boolean; loopNote?:string}
  | {kind:'end'; failures:number}
  | {kind:'error'; text:string};
