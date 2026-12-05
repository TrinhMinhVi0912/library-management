import api from '@/services/api.service';

export async function sendChatMessage(message, history = []) {
  const response = await api.post('/chat/messages', { message, history });
  return response.data?.data || null;
}
