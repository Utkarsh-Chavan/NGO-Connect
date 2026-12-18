import { Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { AuthService } from '../../../../core/auth/auth.service';

type ResetState = 'form' | 'missing' | 'success' | 'invalid';

@Component({
  selector: 'app-reset-password-page',
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <section class="px-5 py-12 sm:px-8 sm:py-16"><div class="mx-auto max-w-md">
      <a routerLink="/login" class="text-sm font-medium text-[#557164] hover:text-[#155c45]">← Back to sign in</a>
      <div class="mt-7 rounded-3xl border border-[#e4ebe3] bg-white p-6 shadow-sm sm:p-9">
        <p class="text-xs font-semibold uppercase tracking-[0.15em] text-[#66836e]">Account recovery</p>
        @if (state() === 'success') {
          <h1 class="mt-2 text-3xl font-semibold text-[#173b2e]">Password updated</h1>
          <p class="mt-3 text-sm leading-6 text-[#68796f]">Your password has been changed. Sign in with your new password.</p>
          <a routerLink="/login" class="mt-6 inline-flex min-h-12 w-full items-center justify-center rounded-full bg-[#155c45] px-6 text-sm font-semibold text-white">Continue to sign in</a>
        } @else if (state() === 'missing' || state() === 'invalid') {
          <h1 class="mt-2 text-3xl font-semibold text-[#173b2e]">Reset link unavailable</h1>
          <p class="mt-3 text-sm leading-6 text-[#68796f]">This password reset link is invalid, expired, or already used. Request a new link to continue.</p>
          <a routerLink="/forgot-password" class="mt-6 inline-flex min-h-12 w-full items-center justify-center rounded-full bg-[#155c45] px-6 text-sm font-semibold text-white">Request a new link</a>
        } @else {
          <h1 class="mt-2 text-3xl font-semibold text-[#173b2e]">Choose a new password</h1>
          <p class="mt-3 text-sm leading-6 text-[#68796f]">Use at least 8 characters. Passwords may be up to 72 UTF-8 bytes.</p>
          <form class="mt-6 space-y-5" [formGroup]="form" (ngSubmit)="submit()" novalidate>
            <div><label for="new-password" class="mb-2 block text-sm font-semibold text-[#30493a]">New password</label><input id="new-password" type="password" autocomplete="new-password" formControlName="password" class="min-h-12 w-full rounded-xl border border-[#cfdbd1] px-4 text-base outline-none focus:border-[#528267] focus:ring-4 focus:ring-[#e7f1e8]" />
              @if (form.controls.password.touched && form.controls.password.invalid) { <p class="mt-2 text-sm text-[#a33b32]" role="alert">Password must be at least 8 characters and no more than 72 UTF-8 bytes.</p> }</div>
            <div><label for="confirm-password" class="mb-2 block text-sm font-semibold text-[#30493a]">Confirm new password</label><input id="confirm-password" type="password" autocomplete="new-password" formControlName="confirmation" class="min-h-12 w-full rounded-xl border border-[#cfdbd1] px-4 text-base outline-none focus:border-[#528267] focus:ring-4 focus:ring-[#e7f1e8]" />
              @if (mismatch()) { <p class="mt-2 text-sm text-[#a33b32]" role="alert">Passwords do not match.</p> }</div>
            @if (error()) { <p class="text-sm text-[#a33b32]" role="alert">{{ error() }}</p> }
            <button type="submit" [disabled]="saving()" [attr.aria-busy]="saving()" class="min-h-12 w-full rounded-full bg-[#155c45] px-6 text-sm font-semibold text-white hover:bg-[#104b39] disabled:opacity-60">{{ saving() ? 'Saving…' : 'Reset password' }}</button>
          </form>
        }
      </div>
    </div></section>
  `,
})
export class ResetPasswordPage implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private token = '';
  protected readonly state = signal<ResetState>('form');
  protected readonly saving = signal(false);
  protected readonly mismatch = signal(false);
  protected readonly error = signal('');
  protected readonly form = new FormGroup({
    password: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(8)] }),
    confirmation: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  ngOnInit(): void {
    const fragment = this.route.snapshot.fragment;
    this.token = fragment ? new URLSearchParams(fragment).get('token') ?? '' : '';
    this.location.replaceState(this.router.url.split('#')[0] || '/reset-password');
    if (!/^[A-Za-z0-9_-]{43}$/.test(this.token)) this.state.set('missing');
  }

  protected submit(): void {
    this.error.set('');
    this.mismatch.set(this.form.controls.password.value !== this.form.controls.confirmation.value);
    if (this.form.invalid || this.mismatch() || this.saving()) { this.form.markAllAsTouched(); return; }
    if (new TextEncoder().encode(this.form.controls.password.value).length > 72) {
      this.form.controls.password.setErrors({ maxBytes: true });
      return;
    }
    this.saving.set(true);
    this.auth.resetPassword(this.token, this.form.controls.password.value)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => this.state.set('success'),
        error: (error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 400) this.state.set('invalid');
          else this.error.set('We could not update your password right now. Please try again shortly.');
        },
      });
  }
}
