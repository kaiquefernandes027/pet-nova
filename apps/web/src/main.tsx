import '@fontsource-variable/dm-sans';
import '@fontsource-variable/outfit';
import './styles.css';
import './pet.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { queryClient, session } from './api';
import { Require } from './common';
import { Layout } from './layout';
import { Catalog, Home } from './pages/catalog';
import { Button, Empty, Loading } from './ui';

const Guidance = lazy(() => import('./pages/account').then((module) => ({ default: module.Guidance })));
const MyAccount = lazy(() => import('./pages/account').then((module) => ({ default: module.MyAccount })));
const Notifications = lazy(() => import('./pages/account').then((module) => ({ default: module.Notifications })));
const PrivacyPage = lazy(() => import('./pages/account').then((module) => ({ default: module.PrivacyPage })));
const AdminLayout = lazy(() => import('./pages/admin').then((module) => ({ default: module.AdminLayout })));
const Governance = lazy(() => import('./pages/admin').then((module) => ({ default: module.Governance })));
const Metrics = lazy(() => import('./pages/admin').then((module) => ({ default: module.Metrics })));
const Reports = lazy(() => import('./pages/admin').then((module) => ({ default: module.Reports })));
const Reviews = lazy(() => import('./pages/admin').then((module) => ({ default: module.Reviews })));
const Users = lazy(() => import('./pages/admin').then((module) => ({ default: module.Users })));
const MyAdoptions = lazy(() => import('./pages/adoptions').then((module) => ({ default: module.MyAdoptions })));
const ReceivedAdoptions = lazy(() => import('./pages/adoptions').then((module) => ({ default: module.ReceivedAdoptions })));
const AuthPage = lazy(() => import('./pages/auth').then((module) => ({ default: module.AuthPage })));
const Casework = lazy(() => import('./pages/casework').then((module) => ({ default: module.Casework })));
const Matches = lazy(() => import('./pages/casework').then((module) => ({ default: module.Matches })));
const SightingPage = lazy(() => import('./pages/casework').then((module) => ({ default: module.SightingPage })));
const Sightings = lazy(() => import('./pages/casework').then((module) => ({ default: module.Sightings })));
const InterestPage = lazy(() => import('./pages/detail').then((module) => ({ default: module.InterestPage })));
const PetDetail = lazy(() => import('./pages/detail').then((module) => ({ default: module.PetDetail })));
const MapPage = lazy(() => import('./pages/map').then((module) => ({ default: module.MapPage })));
const Messages = lazy(() => import('./pages/messages').then((module) => ({ default: module.Messages })));
const PosterPage = lazy(() => import('./pages/poster').then((module) => ({ default: module.PosterPage })));
const PublishMenu = lazy(() => import('./pages/publish').then((module) => ({ default: module.PublishMenu })));
const PublishPage = lazy(() => import('./pages/publish').then((module) => ({ default: module.PublishPage })));

function Recovery() {
  const { hash } = useLocation();
  return <AuthPage key={hash} mode="recover" />;
}

function Application() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return <Routes><Route element={<Layout />}>
    <Route index element={<Home />} />
    <Route path="animais" element={<Catalog key="all" mode="ALL" />} />
    <Route path="animais/perdidos" element={<Catalog key="lost" mode="LOST" />} />
    <Route path="animais/encontrados" element={<Catalog key="found" mode="FOUND" />} />
    <Route path="animais/:code" element={<PetDetail />} />
    <Route path="adocao" element={<Catalog key="adoption" mode="ADOPTION" />} />
    <Route path="adocao/:code" element={<PetDetail adoption />} />
    <Route path="mapa" element={<MapPage />} />
    <Route path="cartaz/:code" element={<PosterPage />} />
    <Route path="orientacoes" element={<Guidance />} />
    <Route path="privacidade" element={<PrivacyPage />} />
    <Route path="termos" element={<Guidance terms />} />
    <Route path="entrar" element={<AuthPage key="login" mode="login" />} />
    <Route path="cadastro" element={<AuthPage key="register" mode="register" />} />
    <Route path="verificar" element={<AuthPage key="verify" mode="verify" />} />
    <Route path="recuperar-senha" element={<Recovery />} />
    <Route path="publicar" element={<PublishMenu />} />
    <Route path="publicar/:kind" element={<Require><PublishPage /></Require>} />
    <Route path="animais/:code/avistamento" element={<Require><SightingPage /></Require>} />
    <Route path="adocao/:code/interesse" element={<Require><InterestPage /></Require>} />
    <Route path="meus-casos" element={<Require><Casework /></Require>} />
    <Route path="meus-casos/:id/editar" element={<Require><PublishPage /></Require>} />
    <Route path="meus-casos/:id/avistamentos" element={<Require><Sightings /></Require>} />
    <Route path="meus-casos/:id/correspondencias" element={<Require><Matches /></Require>} />
    <Route path="meus-avistamentos" element={<Require><Sightings own /></Require>} />
    <Route path="meus-avistamentos/:id/editar" element={<Require><SightingPage /></Require>} />
    <Route path="minhas-adocoes" element={<Require><MyAdoptions /></Require>} />
    <Route path="minhas-adocoes/:id" element={<Require><ReceivedAdoptions /></Require>} />
    <Route path="mensagens" element={<Require><Messages /></Require>} />
    <Route path="mensagens/:id" element={<Require><Messages /></Require>} />
    <Route path="notificacoes" element={<Require><Notifications /></Require>} />
    <Route path="minha-conta" element={<Require><MyAccount /></Require>} />
    <Route path="admin" element={<Require roles={['ADMIN', 'MODERATOR']}><AdminLayout /></Require>}>
      <Route index element={<Metrics />} /><Route path="moderacao" element={<Reviews />} /><Route path="denuncias" element={<Reports />} />
      <Route path="usuarios" element={<Require roles={['ADMIN']}><Users /></Require>} />
      <Route path="governanca" element={<Require roles={['ADMIN']}><Governance /></Require>} />
    </Route>
    <Route path="*" element={<Empty title="Página não encontrada" action={<Button asChild><Link to="/">Voltar ao início</Link></Button>} />} />
  </Route></Routes>;
}

session.start();
createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={queryClient}><BrowserRouter><Suspense fallback={<Loading />}><Application /></Suspense></BrowserRouter></QueryClientProvider></StrictMode>,
);
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
