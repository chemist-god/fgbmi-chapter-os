import { Global, Module } from '@nestjs/common';
import { ActorLoader } from './actor.loader';

@Global()
@Module({ providers: [ActorLoader], exports: [ActorLoader] })
export class PolicyModule {}
