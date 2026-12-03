import { describe, expect, it } from 'vitest'
import {
  COMMAND_ACK_NOT_OBSERVABLE,
  FAN_SPEED_NOT_REPORTED,
  SENDING_FEEDBACK,
  feedbackFromFailure,
  feedbackFromResult,
  mentionsFan,
} from '../lib/commandFeedback'
import { ApiError } from '../api/client'

const base = {
  delivery: 'published_to_broker' as const,
  deviceAcknowledged: false,
  commandId: 'audit-1',
}

describe('command feedback phases', () => {
  it('starts in a sending phase that claims nothing about the machine', () => {
    expect(SENDING_FEEDBACK.phase).toBe('sending')
    expect(SENDING_FEEDBACK.detail).toContain('Nothing has reached the machine yet')
  })

  it('reports broker publication without claiming execution', () => {
    const feedback = feedbackFromResult(base)
    expect(feedback.phase).toBe('published')
    expect(feedback.title).toBe('Published to the broker')
    expect(feedback.detail).toContain('fresh telemetry')
    expect(feedback.commandId).toBe('audit-1')
  })

  it('distinguishes a buffered command that never left the process', () => {
    const feedback = feedbackFromResult({ ...base, delivery: 'buffered_not_sent' })
    expect(feedback.phase).toBe('queued_not_sent')
    expect(feedback.tone).toBe('warning')
    expect(feedback.detail).toContain('will not take effect')
  })

  it('reports an acknowledgement only when the API itself reports one', () => {
    const feedback = feedbackFromResult({ ...base, deviceAcknowledged: true })
    expect(feedback.phase).toBe('acknowledged')
    expect(feedback.detail).toContain('fresh telemetry')
  })

  it('states that a later acknowledgement is not observable through the API', () => {
    expect(COMMAND_ACK_NOT_OBSERVABLE).toContain('no API endpoint returns the audit row')
    // The 202 contract always carries false today, so nothing may render "acknowledged".
    expect(feedbackFromResult(base).phase).not.toBe('acknowledged')
  })
})

describe('command failures', () => {
  it('shows the backend rejection reason verbatim for a guard/range rejection', () => {
    const error = new ApiError(
      'VALIDATION_FAILED',
      'Motor speed must be between 1 and 100.',
      422,
      { value: ['Motor speed must be between 1 and 100.'] },
    )
    const feedback = feedbackFromFailure(error)
    expect(feedback.phase).toBe('rejected')
    expect(feedback.title).toBe('Rejected')
    expect(feedback.reason).toBe('Motor speed must be between 1 and 100.')
    expect(feedback.detail).toBe('Motor speed must be between 1 and 100.')
  })

  it('falls back to the backend message when a rejection carries no details', () => {
    const feedback = feedbackFromFailure(new ApiError('MQTT_UNAVAILABLE', 'No broker available.', 503))
    expect(feedback.phase).toBe('rejected')
    expect(feedback.detail).toBe('No broker available.')
  })

  it('treats an unreachable server as no answer, not as a rejection', () => {
    const feedback = feedbackFromFailure(
      new ApiError('NETWORK_ERROR', 'Cannot reach the 3awedlou server. Check your connection.', 0),
    )
    expect(feedback.phase).toBe('no_answer')
    expect(feedback.title).toBe('No answer')
    expect(feedback.detail).toContain('check fresh telemetry')
  })

  it('treats a non-API failure as no answer', () => {
    const feedback = feedbackFromFailure(new Error('boom'))
    expect(feedback.phase).toBe('no_answer')
    expect(feedback.detail).toContain('unknown')
  })

  it('recognises a fan rejection so the unconfirmed channel can be explained', () => {
    expect(mentionsFan('setFan is rejected by the Mega')).toBe(true)
    expect(mentionsFan(FAN_SPEED_NOT_REPORTED)).toBe(true)
    expect(mentionsFan('Motor speed must be between 1 and 100.')).toBe(false)
    expect(mentionsFan(undefined)).toBe(false)
  })
})
