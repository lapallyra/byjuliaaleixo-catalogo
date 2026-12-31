import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { OrderAccessRecoveryCard } from "./OrderAccessRecoveryCard";

export const TrackingView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const navigate = useNavigate();
  const [initialOrderRef, setInitialOrderRef] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const codeParam = (params.get("code") || "").trim().toUpperCase();
    const tokenParam = (params.get("t") || "").trim().toLowerCase();

    if (codeParam && /^[0-9a-f]{16,128}$/.test(tokenParam)) {
      navigate(
        `/acompanhar/${encodeURIComponent(codeParam)}?t=${encodeURIComponent(tokenParam)}`,
        { replace: true }
      );
      return;
    }

    if (codeParam) {
      setInitialOrderRef(codeParam);
    }
  }, [navigate]);

  return (
    <OrderAccessRecoveryCard
      scope="tracking"
      initialOrderRef={initialOrderRef}
      allowOrderRefEdit={true}
      onBack={onBack}
      onRecovered={(recovered) => {
        const targetPath =
          recovered.trackingPath ||
          (recovered.trackingToken
            ? `/acompanhar/${encodeURIComponent(recovered.code)}?t=${encodeURIComponent(recovered.trackingToken)}`
            : "/");
        navigate(targetPath, { replace: true });
      }}
    />
  );
};
