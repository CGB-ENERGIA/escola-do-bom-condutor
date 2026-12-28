import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import { sessao } from "./lib/api";
import Login from "./pages/Login";
import Dash from "./pages/Dash";
import Aderencia from "./pages/Aderencia";
import Cobertura from "./pages/Cobertura";
import Teorica from "./pages/Teorica";
import Pratica from "./pages/Pratica";
import Detalhamento from "./pages/Detalhamento";
import Configuracao from "./pages/Configuracao";
import BancoDados from "./pages/BancoDados";
import MapaCalor from "./pages/MapaCalor";
import Insights from "./pages/Insights";
import Questoes from "./pages/Questoes";
import Usuarios from "./pages/Usuarios";

function Protegido({ children }: { children: React.ReactNode }) {
  return sessao.get() ? <>{children}</> : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Protegido><Layout /></Protegido>}>
        <Route index element={<Dash />} />
        <Route path="cobertura" element={<Cobertura />} />
        <Route path="teorica" element={<Teorica />} />
        <Route path="pratica" element={<Pratica />} />
        <Route path="detalhamento" element={<Detalhamento />} />
        <Route path="mapa-de-calor" element={<MapaCalor />} />
        <Route path="insights" element={<Insights />} />
        <Route path="aderencia" element={<Aderencia />} />
        <Route path="banco-de-dados" element={<BancoDados />} />
        <Route path="usuarios" element={<Usuarios />} />
        <Route path="questoes" element={<Questoes />} />
        <Route path="colaboradores" element={<Configuracao />} />
        <Route path="configuracao" element={<Navigate to="/colaboradores" replace />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
