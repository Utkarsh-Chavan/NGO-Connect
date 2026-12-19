import { Component, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { AuthService } from '../../../../core/auth/auth.service';

@Component({
  selector: 'app-forgot-password-page',
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <section class="px-5 py-12 sm:px-8 sm:py-16"><div class="mx-auto max-w-md">
      <a routerLink="/login" class="text-sm font-medium text-[#557164] hover:text-[#155c45]">← Back to sign in</a>
      <div class="mt-7 rounded-3xl border border-[#e4ebe3] bg-white p-6 shadow-sm sm:p-9">
        <p class="text-xs font-semibold uppercase tracking-[0.15em] text-[#66836e]">Account recovery</p>
        <h1 class="mt-2 text-3xl font-semibold tracking-tight text-[#173b2e]">Forgot your password?</h1>
        <p class="mt-3 text-sm leading-6 text-[#68796f]">Enter your account email. If an account exists, we’ll send a password reset link.</p>
        @if (submitted()) {
          <p class="mt-6 rounded-xl border border-[#cfe2cf] bg-[#f1f8ef] px-4 py-3 text-sm leading-6 text-[#285b46]" role="status">If an account exists for that email, password reset instructions will be sent. Check your inbox.</p>
        } @else {
          <form class="mt-6 space-y-5" (submit)="submit($event)" novalidate>
            <div><label for="reset-email" class="mb-2 block text-sm font-semibold text-[#30493a]">Email address</label>
              <input id="reset-email" type="email" autocomplete="email" inputmode="email" [formControl]="email" [attr.aria-invalid]="email.invalid && email.touched" class="min-h-12 w-full rounded-xl border border-[#cfdbd1] px-4 text-base outline-none focus:border-[#528267] focus:ring-4 focus:ring-[#e7f1e8]" placeholder="you@example.org" />
              @if (email.invalid && email.touched) { <p class="mt-2 text-sm text-[#a33b32]" role="alert">Enter a valid email address.</p> }
            </div>
            @if (error()) { <p class="text-sm text-[#a33b32]" role="alert">{{ error() }}</p> }
            <button type="submit" [disabled]="sending()" [attr.aria-busy]="sending()" class="min-h-12 w-full rounded-full bg-[#155c45] px-6 text-sm font-semibold text-white hover:bg-[#104b39] disabled:opacity-60">{{ sending() ? 'Sending…' : 'Send reset link' }}</button>
          </form>
        }
      </div>
    </div></section>
  `,
})
export class ForgotPasswordPage {
  private readonly auth = inject(AuthService);
  protected readonly email = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email, Validators.maxLength(150)] });
  protected readonly sending = signal(false);
  protected readonly submitted = signal(false);
  protected readonly error = signal('');

  protected submit(event: SubmitEvent): void {
    event.preventDefault();
    this.error.set('');
    if (this.email.invalid || this.sending()) { this.email.markAsTouched(); return; }
    this.sending.set(true);
    this.auth.requestPasswordReset(this.email.value.trim()).pipe(finalize(() => this.sending.set(false))).subscribe({
      next: () => this.submitted.set(true),
      error: () => this.error.set('We could not process that request right now. Please try again shortly.'),
    });
  }
}
