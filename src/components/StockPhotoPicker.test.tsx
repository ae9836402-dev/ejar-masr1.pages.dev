import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../contexts/ToastContext'
import { StockPhotoPicker } from './StockPhotoPicker'

const apiPost = vi.fn()
vi.mock('../lib/api', () => ({ apiPost: (...a: unknown[]) => apiPost(...a) }))

const hits = [{ id: 11, thumb: 'https://images.pexels.com/photos/11/a.jpeg', photographer: 'Ali Hassan', pageUrl: 'https://www.pexels.com/photo/a-11/' }, { id: 12, thumb: 'https://images.pexels.com/photos/12/b.jpeg', photographer: 'Sara N', pageUrl: 'https://www.pexels.com/photo/b-12/' }]
const setup = (o: { canAddBody?: boolean } = {}) => {
  const onPick = vi.fn()
  render(<ToastProvider><StockPhotoPicker defaultQuery="modern apartment interior" altDefault="شقة للإيجار" canAddBody={o.canAddBody ?? true} onPick={onPick} /></ToastProvider>)
  fireEvent.click(screen.getByText('صور مجانية (Pexels)'))
  return onPick
}
beforeEach(() => apiPost.mockReset())

describe('StockPhotoPicker', () => {
  it('searches with the typed words and shows the photographers', async () => {
    apiPost.mockResolvedValueOnce({ hits })
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'ابحث' }))
    expect(await screen.findByText('Ali Hassan')).toBeInTheDocument()
    expect(screen.getByText('Sara N')).toBeInTheDocument()
    expect(apiPost).toHaveBeenCalledWith('/api/articles-admin', { action: 'stock-search', query: 'modern apartment interior' })
  })
  it('picking "غلاف" copies the photo and hands it to the editor with the default alt', async () => {
    apiPost.mockResolvedValueOnce({ hits }).mockResolvedValueOnce({ image: { id: 'demo:articles/pexels-11', alt: 'شقة للإيجار', credit: 'صورة بواسطة Ali Hassan على Pexels', creditUrl: 'https://www.pexels.com/photo/a-11/' } })
    const onPick = setup()
    fireEvent.click(screen.getByRole('button', { name: 'ابحث' }))
    await screen.findByText('Ali Hassan')
    fireEvent.click(screen.getAllByRole('button', { name: 'غلاف' })[0])
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1))
    expect(onPick.mock.calls[0][0]).toBe('cover')
    expect(onPick.mock.calls[0][1]).toMatchObject({ id: 'demo:articles/pexels-11', credit: expect.stringContaining('Pexels') })
    expect(apiPost).toHaveBeenLastCalledWith('/api/articles-admin', { action: 'stock-add', photoId: 11, alt: 'شقة للإيجار' })
  })
  it('hides "داخل المقال" when the article already has the maximum number of pictures', async () => {
    apiPost.mockResolvedValueOnce({ hits })
    setup({ canAddBody: false })
    fireEvent.click(screen.getByRole('button', { name: 'ابحث' }))
    await screen.findByText('Ali Hassan')
    expect(screen.queryByRole('button', { name: 'داخل المقال' })).toBeNull()
  })
  it('shows the server message when the free photos are not switched on', async () => {
    apiPost.mockRejectedValueOnce(new Error('الصور المجانية مش متفعّلة. ضيف PEXELS_API_KEY'))
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'ابحث' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('PEXELS_API_KEY')
  })
  it('says so when nothing was found, and does not search an empty box', async () => {
    apiPost.mockResolvedValueOnce({ hits: [] })
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'ابحث' }))
    expect(await screen.findByText(/مفيش نتايج/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/كلمة البحث/), { target: { value: '  ' } })
    expect(screen.getByRole('button', { name: 'ابحث' })).toBeDisabled()
  })
})
