import { Routes, Route, Navigate, NavLink, useNavigate } from "react-router-dom";
import { getToken, setToken } from "./api.js";
import Login from "./pages/Login.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import ContractDetail from "./pages/ContractDetail.jsx";
import Setup from "./pages/Setup.jsx";
import Agent from "./pages/Agent.jsx";

function Layout({ children }) {
  const navigate = useNavigate();
  const logout = () => {
    setToken(null);
    navigate("/login");
  };
  return (
    <>
      <header className="nav">
        <strong className="brand">Ouch</strong>
        <NavLink to="/">Credits</NavLink>
        <NavLink to="/agent">Contract agent</NavLink>
        <NavLink to="/setup">Setup</NavLink>
        <button className="link" onClick={logout}>Log out</button>
      </header>
      <main className="container">{children}</main>
    </>
  );
}

const Private = ({ children }) => (getToken() ? <Layout>{children}</Layout> : <Navigate to="/login" replace />);

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Private><Dashboard /></Private>} />
      <Route path="/contracts/:id/:month" element={<Private><ContractDetail /></Private>} />
      <Route path="/setup" element={<Private><Setup /></Private>} />
      <Route path="/agent" element={<Private><Agent /></Private>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
