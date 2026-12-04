import { Bell, MapPin, Menu, PawPrint, Plus } from 'lucide-react';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { get, session } from './api';
import { allowed, useSession } from './common';
import { Button, ErrorNotice } from './ui';

function Brand() { return <Link to="/" className="brand"><span className="brand-mark"><PawPrint size={22} /></span>Pet Nova</Link>; }

export function Layout() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>();
  const [menu, setMenu] = useState(false);
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => get<{ demo: boolean }>('/settings') });
  return <>
    <a href="#conteudo" className="skip-link">Pular para o conteúdo</a>
    <header className="site-header"><div className="wrap header-row">
      <Brand />
      <nav className="primary-nav" aria-label="Navegação principal">
        <NavLink to="/animais/perdidos">Perdidos</NavLink><NavLink to="/animais/encontrados">Encontrados</NavLink>
        <NavLink to="/adocao">Adoção</NavLink><NavLink to="/mapa">Mapa</NavLink>
      </nav>
      <div className="header-actions">
        {user ? <>
          <Button asChild size="icon" variant="ghost"><Link to="/notificacoes" aria-label="Notificações"><Bell size={20} /></Link></Button>
          <div className="account-menu"><Button size="icon" variant="outline" onClick={() => setMenu(!menu)} aria-label="Menu da conta" aria-expanded={menu}><Menu size={20} /></Button>
            {menu && <div className="panel stack account-popover" onClick={() => setMenu(false)}><Link to="/meus-casos">Meus casos</Link><Link to="/minhas-adocoes">Minhas adoções</Link>
              <Link to="/mensagens">Mensagens</Link><Link to="/minha-conta">Minha conta</Link>
              {allowed(user, 'ADMIN', 'MODERATOR') && <Link to="/admin">Administração</Link>}
              <button className="text-link" onClick={() => void session.logout().then(() => navigate('/')).catch(setError)}>Sair</button></div>}
          </div>
        </> : <Link className="panel-link" to="/entrar">Entrar</Link>}
        <Button asChild><Link to="/publicar"><Plus size={17} /> Publicar</Link></Button>
      </div>
    </div></header>
    <main id="conteudo" className="wrap main" tabIndex={-1}><ErrorNotice error={error} /><Outlet /></main>
    <footer className="site-footer"><div className="wrap footer-grid">
      <div><Brand /><p className="icon-text"><MapPin size={16} /> Nova Andradina, MS</p>{settings.data?.demo && <p>Ambiente de demonstração. Casos e imagens ilustrativos.</p>}</div>
      <nav aria-label="Informações"><Link to="/orientacoes">Orientações</Link><Link to="/privacidade">Privacidade</Link><Link to="/termos">Termos de uso</Link></nav>
    </div></footer>
  </>;
}
