import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { TravelProvider } from "@/contexts/TravelContext";
import { SubscribeGateProvider } from "@/components/travis/SubscribeGate";
import { TripPrefetcher } from "@/components/travis/TripPrefetcher";
import Index from "./pages/Index";
import SearchResults from "./pages/SearchResults";
import NotFound from "./pages/NotFound";
import Onboarding from "./pages/Onboarding";
import SharedBrief from "./pages/SharedBrief";
import { RequireOnboarding } from "@/onboarding/RequireOnboarding";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner theme="dark" position="bottom-center" toastOptions={{ style: { background: "var(--bg-raised)", color: "var(--ink)", border: "1px solid var(--hair-strong)", fontFamily: "var(--sans)" }, actionButtonStyle: { background: "transparent", color: "var(--ink)", textDecoration: "underline", textUnderlineOffset: 3 } }} />

      <BrowserRouter>
        <AuthProvider>
        <TravelProvider>
        <SubscribeGateProvider>
          <TripPrefetcher />
          <Routes>
            <Route path="/onboarding" element={<Onboarding />} />
            {/* Viewers who sign up from a shared brief finish onboarding, then come back to it. */}
            <Route
              path="/share/:id"
              element={
                <RequireOnboarding>
                  <SharedBrief />
                </RequireOnboarding>
              }
            />
            <Route
              path="/"
              element={
                <RequireOnboarding>
                  <Index />
                </RequireOnboarding>
              }
            />
            <Route
              path="/search"
              element={
                <RequireOnboarding>
                  <SearchResults />
                </RequireOnboarding>
              }
            />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </SubscribeGateProvider>
        </TravelProvider>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
