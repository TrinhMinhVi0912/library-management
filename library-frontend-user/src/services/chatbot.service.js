import api from '@/services/api.service';

const chatbotService = {
  async sendMessage(message, history = []) {
    const response = await api.post('/chat/messages', { message, history }, { silent: true });
    return response.data?.data || null;
  },
};

export default chatbotService;
