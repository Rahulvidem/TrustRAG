import "./App.css";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import AppLayout from "./components/AppLayout.jsx";
import { RequireAuthentication, RequireRoles } from "./components/RouteGuards.jsx";
import Assistant from "./pages/Assistant.jsx";
import AuthPage from "./pages/AuthPage.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Documents from "./pages/Documents.jsx";
import ManagementPage from "./pages/ManagementPage.jsx";
import { AuthProvider } from "./context/AuthContext.jsx";

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/forgot-password" element={<AuthPage mode="forgot" />} />
          <Route path="/reset-password" element={<AuthPage mode="reset" />} />
          <Route path="/reset-password/:token" element={<AuthPage mode="reset" />} />
          <Route element={<RequireAuthentication />}>
            <Route element={<AppLayout />}>
              <Route index element={<Dashboard />} />
              <Route path="assistant" element={<Assistant />} />
              <Route path="documents" element={<Documents />} />
              <Route path="history" element={<ManagementPage key="history" type="history" />} />
              <Route element={<RequireRoles roles={["super_admin", "organization_admin"]} />}>
                <Route path="users" element={<ManagementPage key="users" type="users" />} />
              </Route>
              <Route element={<RequireRoles roles={["super_admin", "organization_admin"]} />}>
                <Route path="audit" element={<ManagementPage key="audit" type="audit" />} />
              </Route>
              <Route path="settings" element={<ManagementPage key="settings" type="settings" />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
