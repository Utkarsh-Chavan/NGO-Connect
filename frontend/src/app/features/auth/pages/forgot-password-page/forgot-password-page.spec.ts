import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { environment } from '../../../../../environments/environment';
import { ForgotPasswordPage } from './forgot-password-page';

const api = environment.apiBaseUrl.replace(/\/$/, '');
const resetRequestUrl = `${api}/auth/forgot-password`;

describe('ForgotPasswordPage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [ForgotPasswordPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  it('posts exactly once for a valid native form submission and prevents document navigation', () => {
    const fixture = TestBed.createComponent(ForgotPasswordPage);
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector('#reset-email') as HTMLInputElement;
    input.value = 'member@example.test';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();

    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    const submitEvent = new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(submitEvent);

    expect(submitEvent.defaultPrevented).toBe(true);
    const request = http.expectOne(resetRequestUrl);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ email: 'member@example.test' });
    request.flush({ success: true, message: 'If an account exists, instructions will be sent.' });
    fixture.detectChanges();

    http.expectNone(resetRequestUrl);
    expect(fixture.nativeElement.textContent).toContain('password reset instructions will be sent');
  });
});
