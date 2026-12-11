import { Link, Outlet, useNavigate } from "react-router-dom";
import { getPortalToken, setPortalToken } from "./papi.js";

// Nimbus Cloud: the public site and client area
export default function PortalLayout() {
  const navigate = useNavigate();
  const loggedIn = Boolean(getPortalToken());
  return (
    <div className="portal-site">
      <header className="pnav">
        <Link to="/portal" className="brand"><span className="logo">N</span> Nimbus Datacenter</Link>
        <span className="muted">Dedicated racks in Pune · billed by the GB</span>
        <span className="spacer" />
        <Link to="/portal#pricing">Pricing</Link>
        {loggedIn ? (
          <>
            <Link to="/portal/account">My account</Link>
            <button className="ghost" onClick={() => { setPortalToken(null); navigate("/portal"); }}>Log out</button>
          </>
        ) : (
          <>
            <Link to="/portal/login">Log in</Link>
            <button onClick={() => navigate("/portal/signup")}>Get started</button>
          </>
        )}
      </header>
      <Outlet />
    </div>
  );
}
