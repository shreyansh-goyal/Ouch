import { Routes, Route, Navigate, NavLink, useNavigate } from "react-router-dom";
import { getToken, setToken } from "./api.js";
import Login from "./pages/Login.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import ContractDetail from "./pages/ContractDetail.jsx";
import Setup from "./pages/Setup.jsx";
import Agent from "./pages/Agent.jsx";
import PortalLayout from "./portal/PortalLayout.jsx";
import Landing from "./portal/Landing.jsx";
import PortalAuth from "./portal/PortalAuth.jsx";
import Order from "./portal/Order.jsx";
import Welcome from "./portal/Welcome.jsx";
import Account from "./portal/Account.jsx";

// Set VITE_CONTROL_ROOM_URL at build time when deployed
const CONTROL_ROOM = import.meta.env.VITE_CONTROL_ROOM_URL || "http://localhost:5200";

// Ouch admin console (Nimbus staff)
function Shell({ children }) {
  const navigate = useNavigate();
  const logout = () => {
    setToken(null);
    navigate("/login");
  };
  return (
    <div className="shell">
      <nav className="sidebar">
        <div className="brand">
          <div className="logo">O</div>
          <div>Ouch<small>Nimbus Datacenter · SLA &amp; billing</small></div>
        </div>
        <NavLink to="/" end>Overview</NavLink>
        <NavLink to="/agent">Contract agent</NavLink>
        <NavLink to="/setup">Customers</NavLink>
        <div className="section">Demo</div>
        <a href={CONTROL_ROOM} target="_blank" rel="noreferrer">Datacenter control room ↗</a>
        <a href="/portal" target="_blank" rel="noreferrer">Client portal ↗</a>
        <div className="bottom">
          <button className="navlink" onClick={logout}>Log out</button>
        </div>
      </nav>
      <main className="content">{children}</main>
    </div>
  );
}

const Private = ({ children }) => (getToken() ? <Shell>{children}</Shell> : <Navigate to="/login" replace />);

export default function App() {
  return (
    <Routes>
      {/* Client portal (Nimbus's customers) */}
      <Route path="/portal" element={<PortalLayout />}>
        <Route index element={<Landing />} />
        <Route path="login" element={<PortalAuth mode="login" />} />
        <Route path="signup" element={<PortalAuth mode="signup" />} />
        <Route path="order" element={<Order />} />
        <Route path="welcome" element={<Welcome />} />
        <Route path="account" element={<Account />} />
      </Route>

      {/* Ouch admin console */}
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Private><Dashboard /></Private>} />
      <Route path="/contracts/:id/:month" element={<Private><ContractDetail /></Private>} />
      <Route path="/setup" element={<Private><Setup /></Private>} />
      <Route path="/agent" element={<Private><Agent /></Private>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
