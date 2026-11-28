import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import type { AppEventMap, AppEventName } from './app-events.js';

/**
 * Pemancar event internal bertipe. Dipanggil service SETELAH transaksi
 * commit, supaya listener tidak bereaksi pada perubahan yang di-rollback.
 * Tidak pernah melempar: kegagalan listener tidak menggagalkan request
 * (listener async, error-nya dicatat @nestjs/event-emitter).
 */
@Injectable()
export class DomainEvents {
  private readonly logger = new Logger(DomainEvents.name);

  constructor(private readonly emitter: EventEmitter2) {}

  emit<K extends AppEventName>(name: K, payload: AppEventMap[K]): void {
    try {
      this.emitter.emit(name, payload);
    } catch (error) {
      this.logger.error(
        `Event ${name} gagal dipancarkan: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** EventEmitterModule + DomainEvents global. Dipakai AppModule dan WorkerModule. */
@Global()
@Module({
  imports: [EventEmitterModule.forRoot()],
  providers: [DomainEvents],
  exports: [DomainEvents],
})
export class EventsModule {}
