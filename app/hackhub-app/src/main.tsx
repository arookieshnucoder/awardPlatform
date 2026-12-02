import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { Notifications } from '@mantine/notifications'
import { ModalsProvider } from '@mantine/modals'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
// Import Mantine styles
import '@mantine/core/styles.css'
import '@mantine/notifications/styles.css'
import './index.css'
import App from './App.tsx'
import { LanguageProvider } from './contexts/LanguageContext.tsx'
import { useAuthStore } from './store/authStore'


const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutes
      gcTime: 10 * 60 * 1000, // 10 minutes
    },
  },
})

useAuthStore.subscribe((current, previous) => {
  if (current.user?.id !== previous.user?.id) queryClient.clear()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MantineProvider
        defaultColorScheme="light"
        theme={{
          primaryColor: 'grape',
          defaultRadius: 'md',
          fontFamily: 'var(--app-font-body)',
          fontSizes: { xs: '0.875rem', sm: '0.9375rem' },
          lineHeights: { xs: '1.65', sm: '1.7', md: '1.75', lg: '1.75', xl: '1.8' },
          headings: { fontFamily: 'var(--app-font-body)' },
        }}
      >
        <ModalsProvider>
          <Notifications />
          <BrowserRouter>
            <LanguageProvider>
              <App />
            </LanguageProvider>
          </BrowserRouter>
        </ModalsProvider>
      </MantineProvider>
    </QueryClientProvider>
  </StrictMode>,
)
